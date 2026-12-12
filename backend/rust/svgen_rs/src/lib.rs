//! svgen_rs — native rasterization core for SVGen Studio.
//!
//! The heavy per-pixel work (scanline polygon filling, gradient sampling,
//! alpha blending, supersample downsampling) lives here in Rust. The Python
//! backend parses the SVG, computes geometry and paints specs, and streams a
//! compact binary command list through a C ABI.
//!
//! No external crates; pure `std` so it builds anywhere cargo exists.

#![allow(clippy::too_many_arguments)]

use std::cell::RefCell;
use std::ffi::{c_void, CString};
use std::os::raw::c_char;
use std::panic;
use std::slice;

mod gif;

thread_local! {
    /// Why the last call on this thread failed. The returned pointer stays
    /// valid until the next `svgen_last_error` on the same thread.
    static LAST_ERROR: RefCell<Option<CString>> = const { RefCell::new(None) };
}

fn set_last_error(msg: &str) {
    LAST_ERROR.with(|slot| {
        *slot.borrow_mut() = CString::new(msg).ok();
    });
}

/// A human-readable reason for the previous failure, or NULL.
///
/// The pointer is owned by the library: copy it before the next call on this
/// thread. Panics are reported here too, so a caught panic is diagnosable.
#[no_mangle]
pub extern "C" fn svgen_last_error() -> *const c_char {
    LAST_ERROR.with(|slot| {
        slot.borrow()
            .as_ref()
            .map(|c| c.as_ptr())
            .unwrap_or(std::ptr::null())
    })
}

type GradientStop = (f32, u8, u8, u8, u8);
const MAGIC: u32 = 0x5356_4752; // "SVGR"
const VERSION: u32 = 3;
const OP_OPEN: u8 = 4;
const OP_CLOSE: u8 = 5;
const MAX_STACK_BYTES: usize = 128 * 1024 * 1024;
const MAX_LAYERS: usize = 16;
const OP_FILL_PATH: u8 = 3;
const OP_FILL_POLY: u8 = 1;
const OP_FILL_RECT: u8 = 2;

/// Match the service's 24 Mi pixel output limit and 2× per-axis sampling.
const MAX_OUTPUT_PIXELS: usize = 24 * 1024 * 1024;
const MAX_SUBPIXELS: usize = MAX_OUTPUT_PIXELS * 4;

/// GIF dimensions are stored in 16-bit little-endian fields.
const GIF_MAX_DIMENSION: u32 = 65535;

// ---------------------------------------------------------------------------
// Canvas / blending
// ---------------------------------------------------------------------------

struct Canvas {
    w: usize,
    h: usize,
    buf: Vec<u8>, // RGBA
}

impl Canvas {
    /// Wrap a buffer the caller allocated fallibly (`try_reserve`), so an
    /// oversized canvas returns an error instead of aborting the process.
    fn from_buffer(w: usize, h: usize, buf: Vec<u8>) -> Canvas {
        Canvas { w, h, buf }
    }

    #[inline]
    fn blend(&mut self, idx: usize, r: u8, g: u8, b: u8, a: u8) {
        if a == 255 {
            self.buf[idx] = r;
            self.buf[idx + 1] = g;
            self.buf[idx + 2] = b;
            self.buf[idx + 3] = 255;
            return;
        }
        if a == 0 {
            return;
        }
        let src = a as u32 * 255;
        let dst = self.buf[idx + 3] as u32 * (255 - a as u32);
        let total = src + dst;
        for (i, ch) in [r, g, b].iter().enumerate() {
            let sum = *ch as u32 * src + self.buf[idx + i] as u32 * dst;
            self.buf[idx + i] = ((sum + total / 2) / total) as u8;
        }
        self.buf[idx + 3] = ((total + 127) / 255) as u8;
    }

    #[inline]
    fn paint_span(&mut self, y: i32, x0: f32, x1: f32, paint: &Paint) {
        if y < 0 || y >= self.h as i32 {
            return;
        }
        let x0i = (x0.floor().max(0.0)) as usize;
        let x1i = (x1.ceil().min(self.w as f32)) as usize;
        if x0i >= x1i {
            return;
        }
        let base = (y as usize) * self.w * 4;
        for x in x0i..x1i {
            if let Some((r, g, b, a)) = paint.sample(x as f32 + 0.5, y as f32 + 0.5) {
                let coverage = x1.min((x + 1) as f32) - x0.max(x as f32);
                self.blend(base + x * 4, r, g, b, (coverage * a as f32).round() as u8);
            }
        }
    }

    fn paint_rect(&mut self, x: f32, y: f32, w: f32, h: f32, paint: &Paint) {
        let y0 = (y - 0.5).ceil().max(0.0) as i32;
        let y1 = (y + h - 0.5).ceil().min(self.h as f32) as i32;
        for yy in y0..y1 {
            self.paint_span(yy, x, x + w, paint);
        }
    }
}

// ---------------------------------------------------------------------------
// Paints (flat color / linear / radial gradient)
// ---------------------------------------------------------------------------

enum Paint {
    Flat(u8, u8, u8, u8),
    Linear {
        spread: u8,
        ax: f32,
        ay: f32,
        dx: f32,
        dy: f32,
        len2: f32,
        stops: Vec<GradientStop>,
    },
    Ellipse {
        spread: u8,
        transform: [f32; 6],
        stops: Vec<GradientStop>,
    },
    Radial {
        spread: u8,
        ax: f32,
        ay: f32,
        r: f32,
        stops: Vec<GradientStop>,
    },
}

impl Paint {
    #[inline]
    fn sample(&self, px: f32, py: f32) -> Option<(u8, u8, u8, u8)> {
        match self {
            Paint::Flat(r, g, b, a) => Some((*r, *g, *b, *a)),
            Paint::Linear {
                spread,
                ax,
                ay,
                dx,
                dy,
                len2,
                stops,
            } => {
                let u = if *len2 == 0.0 {
                    0.0
                } else {
                    ((px - ax) * dx + (py - ay) * dy) / len2
                };
                sample_stops(stops, u, *spread)
            }
            Paint::Ellipse {
                spread,
                transform: [ax, ay, ia, ib, ic, id],
                stops,
            } => {
                let (x, y) = (px - ax, py - ay);
                let u = (ia * x + ic * y).hypot(ib * x + id * y);
                sample_stops(stops, u, *spread)
            }
            Paint::Radial {
                spread,
                ax,
                ay,
                r,
                stops,
            } => {
                let rr = if *r == 0.0 { 1.0 } else { *r };
                let u = (((px - ax) * (px - ax) + (py - ay) * (py - ay)).sqrt()) / rr;
                sample_stops(stops, u, *spread)
            }
        }
    }
}

#[inline]
fn sample_stops(stops: &[GradientStop], u: f32, spread: u8) -> Option<(u8, u8, u8, u8)> {
    if stops.is_empty() {
        return Some((0, 0, 0, 0));
    }
    if stops.len() == 1 {
        let s = stops[0];
        return Some((s.1, s.2, s.3, s.4));
    }
    let first = stops[0];
    let last = stops[stops.len() - 1];
    let uu = match spread {
        1 => 1.0 - (u.rem_euclid(2.0) - 1.0).abs(),
        2 => u.rem_euclid(1.0),
        _ => u, // pad
    };
    if uu <= first.0 {
        return Some((first.1, first.2, first.3, first.4));
    }
    if uu >= last.0 {
        return Some((last.1, last.2, last.3, last.4));
    }
    for i in 0..stops.len() - 1 {
        let a = stops[i];
        let b = stops[i + 1];
        if a.0 <= uu && uu <= b.0 {
            let span = b.0 - a.0;
            let t = if span == 0.0 { 0.0 } else { (uu - a.0) / span };
            let lrp = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t) as u8;
            return Some((lrp(a.1, b.1), lrp(a.2, b.2), lrp(a.3, b.3), lrp(a.4, b.4)));
        }
    }
    Some((first.1, first.2, first.3, first.4))
}

// ---------------------------------------------------------------------------
// Polygon filling (scanline, active edge table, even-odd / nonzero)
// ---------------------------------------------------------------------------

struct Edge {
    ymin: f32,
    ymax: f32,
    x: f32,
    dxdy: f32,
    w: f32,
}

fn fill_paths(canvas: &mut Canvas, paths: &[Vec<f32>], rule: u8, paint: &Paint) {
    let mut edges = Vec::new();
    let mut y0 = f32::INFINITY;
    let mut y1 = f32::NEG_INFINITY;
    // Collect all oriented edges before scanning. Subpaths contribute to
    // the same parity/winding count, not separate paint operations.
    for pts in paths {
        let n = pts.len() / 2;
        if n < 3 || !pts.iter().all(|v| v.is_finite()) {
            continue;
        }
        for i in 0..n {
            let x0 = pts[i * 2];
            let y0p = pts[i * 2 + 1];
            let j = (i + 1) % n;
            let x1 = pts[j * 2];
            let y1p = pts[j * 2 + 1];
            if y1p == y0p {
                continue;
            }
            y0 = y0.min(y0p.min(y1p));
            y1 = y1.max(y0p.max(y1p));
            if y0p < y1p {
                edges.push(Edge {
                    ymin: y0p,
                    ymax: y1p,
                    x: x0,
                    dxdy: (x1 - x0) / (y1p - y0p),
                    w: 1.0,
                });
            } else {
                edges.push(Edge {
                    ymin: y1p,
                    ymax: y0p,
                    x: x1,
                    dxdy: (x0 - x1) / (y0p - y1p),
                    w: -1.0,
                });
            }
        }
    }
    if edges.is_empty() {
        return;
    }
    // NaN-safe ordering: a plain `partial_cmp().unwrap()` panics on the NaN
    // that a coordinate like `1e999` produces, killing the engine.
    edges.sort_by(|a, b| a.ymin.total_cmp(&b.ymin).then(a.x.total_cmp(&b.x)));

    let sy0 = (y0.floor().max(0.0)) as i32;
    let sy1 = (y1.ceil().min(canvas.h as f32 - 1.0)) as i32;
    if sy0 > sy1 {
        return;
    }

    // active edge table entries: (x, ymax, dxdy, w)
    let mut aet: Vec<(f32, f32, f32, f32)> = Vec::new();
    let mut ei = 0usize;
    for y in sy0..=sy1 {
        let yy = y as f32 + 0.5;
        while ei < edges.len() && edges[ei].ymin <= yy {
            let e = &edges[ei];
            aet.push((e.x + (yy - e.ymin - 1.0) * e.dxdy, e.ymax, e.dxdy, e.w));
            ei += 1;
        }
        aet.retain(|e| e.1 > yy);
        for e in aet.iter_mut() {
            e.0 += e.2;
        }
        aet.sort_by(|a, b| a.0.total_cmp(&b.0));

        if rule == 0 {
            // even-odd
            let mut inside = false;
            let mut start = 0.0f32;
            for e in &aet {
                if !inside {
                    start = e.0;
                }
                inside = !inside;
                if !inside {
                    canvas.paint_span(y, start, e.0, paint);
                }
            }
        } else {
            // non-zero winding
            let mut winding = 0.0f32;
            let mut start: Option<f32> = None;
            for e in &aet {
                let prev = winding;
                winding += e.3;
                if prev == 0.0 && winding != 0.0 {
                    start = Some(e.0);
                } else if prev != 0.0 && winding == 0.0 {
                    if let Some(s) = start {
                        canvas.paint_span(y, s, e.0, paint);
                    }
                    start = None;
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Downsampling (box filter) + background composite
// ---------------------------------------------------------------------------

/// Box-filter downsample in *premultiplied* space.
///
/// Averaging unassociated RGB together with transparent (0,0,0,0) sub-samples
/// halves the colour of every partially covered pixel, giving dark fringes on
/// antialiased edges — and made the native engine disagree with the Python
/// reference on every faded edge.
///
/// Truncating integer division throughout, deliberately: `raster.py` uses
/// `r // a` and `a // cnt`, and any rounding here shows up as a one-byte
/// channel difference between the two engines.
fn downsample(buf: &[u8], pw: usize, ph: usize, s: usize) -> Result<Vec<u8>, &'static str> {
    let w = pw / s;
    let h = ph / s;
    let mut out = Vec::new();
    out.try_reserve_exact(w * h * 4)
        .map_err(|_| "out of memory")?;
    out.resize(w * h * 4, 0);
    if s == 1 {
        out.copy_from_slice(buf);
        return Ok(out);
    }
    if s == 2 {
        for (y, row) in out.chunks_exact_mut(w * 4).enumerate() {
            let a = &buf[8 * y * pw..];
            let b = &a[4 * pw..];
            for ((p, q), dst) in a
                .as_chunks::<8>()
                .0
                .iter()
                .zip(b.as_chunks::<8>().0.iter())
                .zip(row.as_chunks_mut::<4>().0.iter_mut())
            {
                if p == q && p[..4] == p[4..] {
                    if p[3] != 0 {
                        dst.copy_from_slice(&p[..4]);
                    }
                    continue;
                }
                let weights = [p[3], p[7], q[3], q[7]].map(u32::from);
                let sum: u32 = weights.iter().sum();
                if sum == 0 {
                    continue;
                }
                for ch in 0..3 {
                    let total = u32::from(p[ch]) * weights[0]
                        + u32::from(p[ch + 4]) * weights[1]
                        + u32::from(q[ch]) * weights[2]
                        + u32::from(q[ch + 4]) * weights[3];
                    dst[ch] = (total / sum) as u8;
                }
                dst[3] = (sum >> 2) as u8;
            }
        }
        return Ok(out);
    }
    let cnt = (s * s) as u32;
    for oy in 0..h {
        for ox in 0..w {
            let mut r = 0u32;
            let mut g = 0u32;
            let mut b = 0u32;
            let mut a = 0u32;
            for sy in 0..s {
                for sx in 0..s {
                    let idx = ((oy * s + sy) * pw + (ox * s + sx)) * 4;
                    let sa = buf[idx + 3] as u32;
                    r += buf[idx] as u32 * sa;
                    g += buf[idx + 1] as u32 * sa;
                    b += buf[idx + 2] as u32 * sa;
                    a += sa;
                }
            }
            let idx = (oy * w + ox) * 4;
            if let Some(alpha) = std::num::NonZeroU32::new(a) {
                out[idx] = (r / alpha).min(255) as u8;
                out[idx + 1] = (g / alpha).min(255) as u8;
                out[idx + 2] = (b / alpha).min(255) as u8;
            }
            out[idx + 3] = (a / cnt).min(255) as u8;
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Binary command-list parser
// ---------------------------------------------------------------------------

struct Reader<'a> {
    d: &'a [u8],
    p: usize,
}

impl<'a> Reader<'a> {
    fn new(d: &'a [u8]) -> Reader<'a> {
        Reader { d, p: 0 }
    }
    fn u8(&mut self) -> Result<u8, &'static str> {
        if self.p >= self.d.len() {
            return Err("eof:u8");
        }
        let v = self.d[self.p];
        self.p += 1;
        Ok(v)
    }
    fn u16(&mut self) -> Result<u16, &'static str> {
        if self.p + 2 > self.d.len() {
            return Err("eof:u16");
        }
        let v = u16::from_le_bytes([self.d[self.p], self.d[self.p + 1]]);
        self.p += 2;
        Ok(v)
    }
    fn u32(&mut self) -> Result<u32, &'static str> {
        if self.p + 4 > self.d.len() {
            return Err("eof:u32");
        }
        let v = u32::from_le_bytes([
            self.d[self.p],
            self.d[self.p + 1],
            self.d[self.p + 2],
            self.d[self.p + 3],
        ]);
        self.p += 4;
        Ok(v)
    }
    fn f32(&mut self) -> Result<f32, &'static str> {
        let value = f32::from_bits(self.u32()?);
        if !value.is_finite() {
            return Err("non-finite paint coordinate");
        }
        Ok(value)
    }
    fn rgba(&mut self) -> Result<(u8, u8, u8, u8), &'static str> {
        Ok((self.u8()?, self.u8()?, self.u8()?, self.u8()?))
    }
}

fn read_stops(r: &mut Reader) -> Result<Vec<GradientStop>, &'static str> {
    let n = r.u16()? as usize;
    let mut stops = Vec::with_capacity(n);
    for _ in 0..n {
        let off = r.f32()?;
        let (a, b, c, d) = r.rgba()?;
        stops.push((off, a, b, c, d));
    }
    Ok(stops)
}

fn read_paint(r: &mut Reader) -> Result<Paint, &'static str> {
    match r.u8()? {
        0 => {
            let (a, b, c, d) = r.rgba()?;
            Ok(Paint::Flat(a, b, c, d))
        }
        1 => {
            let spread = r.u8()?;
            let ax = r.f32()?;
            let ay = r.f32()?;
            let dx = r.f32()?;
            let dy = r.f32()?;
            let len2 = r.f32()?;
            let stops = read_stops(r)?;
            Ok(Paint::Linear {
                spread,
                ax,
                ay,
                dx,
                dy,
                len2,
                stops,
            })
        }
        2 => {
            let spread = r.u8()?;
            let ax = r.f32()?;
            let ay = r.f32()?;
            let rr = r.f32()?;
            let stops = read_stops(r)?;
            Ok(Paint::Radial {
                spread,
                ax,
                ay,
                r: rr,
                stops,
            })
        }
        3 => {
            let spread = r.u8()?;
            let transform = [r.f32()?, r.f32()?, r.f32()?, r.f32()?, r.f32()?, r.f32()?];
            let stops = read_stops(r)?;
            Ok(Paint::Ellipse {
                spread,
                transform,
                stops,
            })
        }
        _ => Err("bad paint mode"),
    }
}

fn run_ops(canvas: &mut Canvas, data: &[u8]) -> Result<(), &'static str> {
    let mut r = Reader::new(data);
    if r.u32()? != MAGIC {
        return Err("bad magic");
    }
    if r.u32()? != VERSION {
        return Err("bad version");
    }
    let w = r.u32()? as usize;
    let h = r.u32()? as usize;
    let ss = r.u32()? as usize;
    if w.checked_mul(ss) != Some(canvas.w) || h.checked_mul(ss) != Some(canvas.h) {
        return Err("paint dimensions do not match the canvas");
    }
    let _bg = r.rgba()?;
    let n_ops = r.u32()? as usize;
    // Layers are owned only by this render. A malformed or aborted stream
    // drops both the intermediate buffers and the current surface.
    let mut stack: Vec<Vec<u8>> = Vec::new();
    for _ in 0..n_ops {
        match r.u8()? {
            OP_OPEN => {
                let n = canvas.buf.len();
                if stack.len() >= MAX_LAYERS || n > MAX_STACK_BYTES / (stack.len() + 1) {
                    return Err("opacity layers exceed 128 MiB or 16 levels");
                }
                let mut layer = Vec::new();
                layer.try_reserve_exact(n).map_err(|_| "out of memory")?;
                layer.resize(n, 0);
                stack.push(std::mem::replace(&mut canvas.buf, layer));
            }
            OP_CLOSE => {
                let weight = u16::from(r.u8()?);
                let below = stack.pop().ok_or("layer underflow")?;
                let layer = std::mem::replace(&mut canvas.buf, below);
                for (i, p) in layer.as_chunks::<4>().0.iter().enumerate() {
                    if p[3] != 0 {
                        let a = ((u16::from(p[3]) * weight + 127) / 255) as u8;
                        canvas.blend(4 * i, p[0], p[1], p[2], a);
                    }
                }
            }
            op @ (OP_FILL_POLY | OP_FILL_PATH) => {
                let rule = r.u8()?;
                let count = if op == OP_FILL_PATH {
                    r.u32()? as usize
                } else {
                    1
                };
                if count > 1_000_000 || count > (r.d.len() - r.p) / 4 || rule > 1 {
                    return Err("bad path header");
                }
                let mut paths = Vec::new();
                paths.try_reserve(count).map_err(|_| "too many contours")?;
                let mut remaining = 4_000_000usize;
                for _ in 0..count {
                    let n = r.u32()? as usize;
                    if n > (r.d.len() - r.p) / 8 || n > remaining {
                        return Err("bad path length");
                    }
                    remaining -= n;
                    let mut pts = Vec::new();
                    pts.try_reserve(n * 2).map_err(|_| "too many path points")?;
                    for _ in 0..n * 2 {
                        pts.push(r.f32()?);
                    }
                    paths.push(pts);
                }
                let paint = read_paint(&mut r)?;
                fill_paths(canvas, &paths, rule, &paint);
            }
            OP_FILL_RECT => {
                let x = r.f32()?;
                let y = r.f32()?;
                let w = r.f32()?;
                let h = r.f32()?;
                let paint = read_paint(&mut r)?;
                canvas.paint_rect(x, y, w, h, &paint);
            }
            _ => return Err("bad op kind"),
        }
    }
    if !stack.is_empty() {
        return Err("unclosed layer");
    }
    if r.p != data.len() {
        return Err("trailing paint data");
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// C ABI
// ---------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn svgen_version() -> u32 {
    VERSION
}

/// Render a command-list buffer to RGBA pixels.
///
/// Returns 0 on success. On success `out_handle` owns a leaked Box<Vec<u8>>
/// that must be released with `svgen_free`; `out_data` points at its contents.
///
/// # Safety
/// Provide readable input buffers for their stated lengths and distinct,
/// writable, aligned output slots. Release a successful handle exactly once.
#[no_mangle]
pub unsafe extern "C" fn svgen_render(
    ops_ptr: *const u8,
    ops_len: usize,
    width: u32,
    height: u32,
    supersample: u32,
    bg_ptr: *const u8,
    bg_len: usize,
    out_handle: *mut *mut c_void,
    out_data: *mut *mut u8,
    out_len: *mut usize,
    out_w: *mut u32,
    out_h: *mut u32,
) -> i32 {
    // Every out-parameter is written unconditionally below, so a caller that
    // passes NULL would get an access violation instead of an error code.
    if out_handle.is_null()
        || out_data.is_null()
        || out_len.is_null()
        || out_w.is_null()
        || out_h.is_null()
    {
        return -1;
    }

    let result = panic::catch_unwind(|| -> Result<Vec<u8>, &'static str> {
        // `supersample` is caller-supplied; 1<<20 starves the allocation.
        if supersample == 0 || supersample > 8 {
            return Err("supersample out of range (1..=8)");
        }
        if ops_ptr.is_null() || ops_len < 28 {
            return Err("missing or truncated paint header");
        }
        if !(bg_len == 0 || (bg_len == 4 && !bg_ptr.is_null())) {
            return Err("background must be four bytes or empty");
        }
        if width > 8192 || height > 8192 {
            return Err("canvas too large");
        }
        if ops_len > 256 * 1024 * 1024 {
            return Err("paint stream too large");
        }
        let ops = unsafe { slice::from_raw_parts(ops_ptr, ops_len) };
        let mut header = Reader::new(ops);
        if header.u32()? != MAGIC
            || header.u32()? != VERSION
            || header.u32()? != width
            || header.u32()? != height
            || header.u32()? != supersample
        {
            return Err("paint header mismatch");
        }
        let ss = supersample as usize;
        let pw = (width as usize).saturating_mul(ss);
        let ph = (height as usize).saturating_mul(ss);
        if pw == 0 || ph == 0 {
            return Err("bad size");
        }
        // Guard the FULL allocation, not just w*h: 100000x100000 would ask for
        // 160 GB and Rust aborts the process, which catch_unwind cannot trap
        // and Python cannot intercept.
        let pixels = pw.checked_mul(ph).ok_or("canvas too large")?;
        if pixels > MAX_SUBPIXELS || pixels / (ss * ss) > MAX_OUTPUT_PIXELS {
            return Err("canvas too large");
        }
        let bytes = pixels.checked_mul(4).ok_or("canvas too large")?;
        let mut buf: Vec<u8> = Vec::new();
        buf.try_reserve_exact(bytes).map_err(|_| "out of memory")?;
        buf.resize(bytes, 0);
        let mut canvas = Canvas::from_buffer(pw, ph, buf);
        run_ops(&mut canvas, ops)?;

        let mut out = downsample(&canvas.buf, pw, ph, ss)?;

        // Source-over composite onto the requested background.
        //
        // This used to scale by the *background's* alpha, so an opaque
        // background (`ba == 255`) drove every pixel to the background colour
        // and erased the drawing. Coverage has to come from the source alpha.
        if !bg_ptr.is_null() && bg_len >= 4 {
            let bg = unsafe { slice::from_raw_parts(bg_ptr, 4) };
            let ba = bg[3];
            if ba > 0 {
                let da = ba as f32 / 255.0;
                let (br, bgc, bb) = (bg[0] as f32, bg[1] as f32, bg[2] as f32);
                for px in out.as_chunks_mut::<4>().0 {
                    let sa = px[3] as f32 / 255.0;
                    if sa >= 1.0 {
                        continue;
                    }
                    let inv = 1.0 - sa;
                    let scale = da * inv;
                    let alpha = sa + scale;
                    px[0] = ((px[0] as f32 * sa + br * scale) / alpha + 0.5) as u8;
                    px[1] = ((px[1] as f32 * sa + bgc * scale) / alpha + 0.5) as u8;
                    px[2] = ((px[2] as f32 * sa + bb * scale) / alpha + 0.5) as u8;
                    px[3] = ((sa + da * inv) * 255.0 + 0.5) as u8;
                }
            }
        }
        Ok(out)
    });

    unsafe {
        match result {
            Ok(Ok(data)) => {
                let len = data.len();
                let boxed = Box::new(data);
                let raw = Box::into_raw(boxed) as *mut c_void;
                // The handle is the owner: write it first so a caller that
                // aborts between these stores can still free the buffer.
                *out_handle = raw;
                *out_data = boxed_ref_ptr(raw);
                *out_len = len;
                *out_w = width;
                *out_h = height;
                set_last_error("");
                0
            }
            Ok(Err(reason)) => {
                set_last_error(reason);
                *out_handle = std::ptr::null_mut();
                *out_data = std::ptr::null_mut();
                *out_len = 0;
                *out_w = 0;
                *out_h = 0;
                1
            }
            Err(payload) => {
                let text = panic_text(&payload);
                set_last_error(&text);
                *out_handle = std::ptr::null_mut();
                *out_data = std::ptr::null_mut();
                *out_len = 0;
                *out_w = 0;
                *out_h = 0;
                2
            }
        }
    }
}

/// Best-effort text out of a `catch_unwind` payload.
fn panic_text(payload: &Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        format!("panic: {}", s)
    } else if let Some(s) = payload.downcast_ref::<String>() {
        format!("panic: {}", s)
    } else {
        "panic".to_string()
    }
}

/// The data pointer of a `Box<Vec<u8>>` we have already leaked as a raw handle.
///
/// # Safety
/// `handle` must come from `Box::into_raw(Box::new(Vec<u8>))`.
unsafe fn boxed_ref_ptr(handle: *mut c_void) -> *mut u8 {
    let boxed = &*(handle as *const Vec<u8>);
    boxed.as_ptr() as *mut u8
}

/// Free a buffer previously returned by `svgen_render`.
///
/// # Safety
/// Pass NULL or one live handle returned by this library. All outstanding
/// pointers into that allocation become invalid when this function returns.
#[no_mangle]
pub unsafe extern "C" fn svgen_free(handle: *mut c_void) {
    if !handle.is_null() {
        unsafe {
            drop(Box::from_raw(handle as *mut Vec<u8>));
        }
    }
}

/// Encode animated GIF frames (each width*height*4 RGBA) into a GIF.
///
/// `frames_ptr` points at an array of `n_frames` frame pointers; every frame
/// MUST hold at least `width * height * 4` bytes — there is no per-frame length
/// in this ABI, so the caller is responsible for that (Python's `rslib` checks
/// every frame before calling).
///
/// Returns 0 on success and stores the GIF bytes via the handle/data/len
/// outputs (release with `svgen_free`).
///
/// # Safety
/// Provide the frame array and storage described above. Output pointers must
/// be distinct, writable, and aligned. Free the returned handle exactly once.
#[no_mangle]
pub unsafe extern "C" fn svgen_gif_encode(
    frames_ptr: *const *const u8,
    n_frames: u32,
    width: u32,
    height: u32,
    delay_cs: u32,
    loop_forever: u32,
    out_handle: *mut *mut c_void,
    out_data: *mut *mut u8,
    out_len: *mut usize,
) -> i32 {
    if out_handle.is_null() || out_data.is_null() || out_len.is_null() {
        return -1;
    }

    let result = panic::catch_unwind(|| -> Result<Vec<u8>, &'static str> {
        if n_frames == 0 || width == 0 || height == 0 {
            return Err("bad gif params");
        }
        if frames_ptr.is_null() {
            return Err("no frames");
        }
        if width > GIF_MAX_DIMENSION || height > GIF_MAX_DIMENSION {
            // The GIF header stores dimensions in 16 bits; silently truncating
            // produces a file that claims the wrong size.
            return Err("gif dimensions exceed 65535");
        }
        let pixels = (width as usize)
            .checked_mul(height as usize)
            .and_then(|v| v.checked_mul(4))
            .ok_or("gif frame too large")?;
        if pixels > MAX_OUTPUT_PIXELS * 4 {
            return Err("gif frame too large");
        }
        if n_frames > 72_000
            || pixels.saturating_mul(n_frames as usize) > 256 * 1024 * 1024
            || !(1..=65_535).contains(&delay_cs)
        {
            return Err("bad gif length or delay");
        }
        let mut frames: Vec<&[u8]> = Vec::with_capacity(n_frames as usize);
        for i in 0..n_frames {
            let p = unsafe { *frames_ptr.add(i as usize) };
            if p.is_null() {
                return Err("null gif frame");
            }
            frames.push(unsafe { slice::from_raw_parts(p, pixels) });
        }
        Ok(gif::encode_gif(
            &frames,
            width as usize,
            height as usize,
            delay_cs as u16,
            loop_forever != 0,
        ))
    });

    unsafe {
        match result {
            Ok(Ok(data)) => {
                let len = data.len();
                let boxed = Box::new(data);
                let raw = Box::into_raw(boxed) as *mut c_void;
                *out_handle = raw;
                *out_data = boxed_ref_ptr(raw);
                *out_len = len;
                set_last_error("");
                0
            }
            Ok(Err(reason)) => {
                set_last_error(reason);
                *out_handle = std::ptr::null_mut();
                *out_data = std::ptr::null_mut();
                *out_len = 0;
                1
            }
            Err(payload) => {
                set_last_error(&panic_text(&payload));
                *out_handle = std::ptr::null_mut();
                *out_data = std::ptr::null_mut();
                *out_len = 0;
                2
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolated_layers_are_bounded_and_balanced() {
        let render = |ops: &[u8], count: u32| {
            let mut bytes = Vec::new();
            for n in [MAGIC, VERSION, 1, 1, 1, 0, count] {
                bytes.extend(n.to_le_bytes());
            }
            bytes.extend(ops);
            let mut c = Canvas::from_buffer(1, 1, vec![0; 4]);
            run_ops(&mut c, &bytes)
        };
        assert_eq!(render(&[OP_OPEN, OP_CLOSE, 127], 2), Ok(()));
        assert_eq!(render(&[OP_CLOSE, 0], 1), Err("layer underflow"));
        assert_eq!(render(&[OP_OPEN], 1), Err("unclosed layer"));
        assert!(render(&[OP_OPEN; 17], 17).is_err());
    }

    #[test]
    fn winding_is_computed_across_contours() {
        let shapes = vec![
            vec![0., 0., 8., 0., 8., 8., 0., 8.],
            vec![2., 2., 6., 2., 6., 6., 2., 6.],
        ];
        for rule in [0, 1] {
            let mut canvas = Canvas::from_buffer(8, 8, vec![0; 256]);
            fill_paths(&mut canvas, &shapes, rule, &Paint::Flat(255, 0, 0, 255));
            assert_eq!(
                canvas.buf[(4 * 8 + 4) * 4 + 3],
                if rule == 0 { 0 } else { 255 }
            );
            assert_eq!(canvas.buf[3], 255);
        }
    }

    #[test]
    fn translucent_blends_remain_unassociated() {
        let mut c = Canvas::from_buffer(1, 1, vec![0; 4]);
        c.blend(0, 255, 0, 0, 128);
        assert_eq!(c.buf, [255, 0, 0, 128]);
        c.blend(0, 0, 0, 255, 128);
        assert_eq!(c.buf, [85, 0, 170, 192]);
    }

    #[test]
    fn short_paths_are_rejected_before_allocation() {
        let mut stream = Vec::new();
        for n in [MAGIC, VERSION, 1, 1, 1, 0, 1] {
            stream.extend(n.to_le_bytes());
        }
        stream.extend([OP_FILL_POLY, 1]);
        stream.extend(u32::MAX.to_le_bytes());
        let mut canvas = Canvas::from_buffer(1, 1, vec![0; 4]);
        assert_eq!(run_ops(&mut canvas, &stream), Err("bad path length"));
        for i in 0..stream.len() {
            assert!(run_ops(&mut canvas, &stream[..i]).is_err());
        }
    }

    #[test]
    fn checked_ffi_releases_pixels_and_rejects_mismatched_header() {
        let mut data = Vec::new();
        for n in [MAGIC, VERSION, 2, 2, 1, 0, 0] {
            data.extend(n.to_le_bytes());
        }
        let (mut owner, mut ptr, mut len, mut w, mut h) =
            (std::ptr::null_mut(), std::ptr::null_mut(), 0, 0, 0);
        let run = |side,
                   ss,
                   owner: &mut *mut c_void,
                   ptr: &mut *mut u8,
                   len: &mut usize,
                   w: &mut u32,
                   h: &mut u32| {
            // SAFETY: the input is a live byte slice and output slots are distinct.
            unsafe {
                svgen_render(
                    data.as_ptr(),
                    data.len(),
                    side,
                    side,
                    ss,
                    std::ptr::null(),
                    0,
                    owner,
                    ptr,
                    len,
                    w,
                    h,
                )
            }
        };
        assert_eq!(run(2, 1, &mut owner, &mut ptr, &mut len, &mut w, &mut h), 0);
        assert!(!owner.is_null() && !ptr.is_null());
        assert_eq!((len, w, h), (16, 2, 2));
        // SAFETY: this is the unique handle from the successful render.
        unsafe {
            svgen_free(owner);
        }
        assert_eq!(run(1, 2, &mut owner, &mut ptr, &mut len, &mut w, &mut h), 1);
        assert!(owner.is_null() && ptr.is_null());
        assert_eq!((len, w, h), (0, 0, 0));
        assert!(!svgen_last_error().is_null());
    }

    #[test]
    fn reader_rejects_nonfinite_points() {
        for n in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            let data = n.to_le_bytes();
            assert!(Reader::new(&data).f32().is_err());
        }
    }
}
