/**
 * Application-lifetime export shelf. A language change can rebuild the dock;
 * it must never cancel a job, duplicate a download or create a second stream.
 * Only IDs are persisted; the server already retains the exact render request.
 */
import { api } from "./api.js";
import { downloadBlob } from "../core/util.js";
import { bi } from "../i18n/index.js";

const STORE = "svgen.exports.v1";
const live = (state) => state === "running" || state === "queued";
export class ExportQueue {
  constructor(app) {
    this.app = app;
    this.jobs = new Map();
    this.following = new Set();
    this.ids = [];
    this.busy = false;
    this.restoring = false;
    try {
      const stored = JSON.parse(localStorage.getItem(STORE));
      if (Array.isArray(stored)) this.ids = stored.filter((id) => /^[a-f0-9]{16}$/i.test(id)).slice(0, 64);
    } catch {
      /* Session-only fallback. */
    }
    app.on("connection", ({ online }) => {
      if (online) this.restore();
    });
    this.restore();
    this.reapTimer = setInterval(() => this.prune(), 20000);
  }

  writeIds() {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.ids));
    } catch {
      /* Local quota. In-memory jobs are still usable until reload. */
    }
  }

  prune() {
    const now = Date.now() / 1000;
    // Active jobs carry null expiry. A loose comparison coerces null to
    // zero and used to evict every render taking longer than a timer tick.
    const old = this.ids.filter((id) => {
      const job = this.jobs.get(id);
      return job && !live(job.state) && Number.isFinite(job.expires) && job.expires < now;
    });
    for (const id of old) this.drop(id);
  }

  drop(id) {
    this.ids = this.ids.filter((x) => x !== id);
    this.jobs.delete(id);
    this.writeIds();
    this.emit();
  }

  get list() {
    return this.ids.map((id) => this.jobs.get(id)).filter(Boolean);
  }
  emit() {
    this.app.emit("jobs");
  }

  async restore() {
    if (!this.ids.length || this.restoring || this.app.conn.online === false) return;
    this.restoring = true;
    const wanted = new Set(this.ids);
    try {
      const { jobs } = await api.jobs();
      const records = new Map(jobs.map((job) => [job.id, job]));
      for (const id of wanted) {
        const job = records.get(id);
        if (!job) {
          this.drop(id);
          continue;
        }
        // Do not overwrite a terminal event delivered just before the list.
        const existing = this.jobs.get(id);
        if (existing && !live(existing.state)) continue;
        this.jobs.set(id, job);
        if (live(job.state)) this.follow(job, false);
      }
      this.emit();
    } catch {
      /* Keep ids for the next successful watchdog check. */
    } finally {
      this.restoring = false;
    }
  }

  async submit(payload) {
    if (this.busy) return;
    this.busy = true;
    this.emit();
    try {
      const { job } = await api.startJob(payload);
      this.ids = [job.id, ...this.ids.filter((id) => id !== job.id)].slice(0, 64);
      this.writeIds();
      this.jobs.set(job.id, job);
      this.follow(job, true);
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  async follow(job, autoDownload) {
    if (this.following.has(job.id)) return;
    this.following.add(job.id);
    try {
      await api.followJob(job.id, {
        onUpdate: (next) => {
          this.jobs.set(job.id, next);
          this.emit();
        },
      });
      if (autoDownload) await this.download(job.id);
    } catch (error) {
      if (error.status === 404) this.drop(job.id);
      else if (live(this.jobs.get(job.id)?.state)) this.app.toastMessage(error.message, "err");
    } finally {
      this.following.delete(job.id);
      this.emit();
    }
  }

  async download(id) {
    const job = this.jobs.get(id);
    if (job?.state !== "done") return;
    try {
      const data = await api.jobResult(id);
      if (!data.size) throw Error(bi("空文件，请重试", "Empty output; retry the job."));
      downloadBlob(data, job.filename);
    } catch (error) {
      this.error(error, id);
    }
  }

  async retry(id) {
    try {
      const { job } = await api.job(id);
      if (!job.request?.svg) throw Error(bi("请求已失效", "Render request is no longer available"));
      await this.submit(job.request);
    } catch (error) {
      this.error(error, id);
    }
  }

  async cancel(id) {
    try {
      const { job } = await api.cancelJob(id);
      this.jobs.set(id, job);
      this.emit();
    } catch (error) {
      this.error(error, id);
    }
  }

  error(error, id) {
    if (error.status === 404) this.drop(id);
    this.app.toastMessage(
      error.status === 404 ? bi("任务已过期，请重新导出。", "Job expired. Start a new export.") : error.message,
      "warn",
    );
  }
}
