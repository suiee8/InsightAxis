"""Run only the signed session boundary against a disposable SQLite store."""

import os
from pathlib import Path

import uvicorn
from fastapi import FastAPI

from insightaxis_api.boundary import Boundary
from insightaxis_api.config import Settings
from insightaxis_api.private_host import PrivateHostMiddleware
from insightaxis_api.sessions import Sessions

root = Path(os.environ["IA_DATA_DIR"])
settings = Settings(_env_file=None)
app = FastAPI()
app.state.api_token = os.environ["IA_API_TOKEN"]
owner = "owner@example.test"
sessions = Sessions(root / "fixture.sqlite", os.environ["AUTH_SECRET"], owner, owner)
app.state.sessions = sessions
app.state.required_tasks = []
app.add_middleware(PrivateHostMiddleware, sessions=sessions)
app.add_middleware(Boundary, settings=settings)


@app.get("/api/v1/time")
def clock():
    return {"server_time": 1}


uvicorn.run(app, host="127.0.0.1", port=18000, access_log=False)
