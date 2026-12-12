#!/usr/bin/env python3
"""Run from the source root; no installed `svgen` command is required.

    python3 backend/svgen.py info
    python3 backend/svgen.py serve --host 127.0.0.1 --port 8090 --open

For batch rendering and HTTP clients, see docs/RENDERING.md.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from svgen.cli import main  # noqa: E402

if __name__ == "__main__":
    main()
