"""python -m engine   (reads .env; see .env.example)"""
import os

import uvicorn

from .app import create_app
from .deps import build_deps
from .settings import Settings

if __name__ == "__main__":
    settings = Settings.from_env()
    uvicorn.run(create_app(build_deps(settings)), host=os.environ.get("HOST", "0.0.0.0"), port=int(os.environ.get("PORT", "8000")),
                ws_max_size=2 ** 20)
