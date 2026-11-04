"""Server entry point of the filesystem agent: ``polder-filesystem-server``.

Binds to ``server.host``/``server.port`` from the configuration (``127.0.0.1:7777`` by
default); ``--host`` and ``--port`` override them. Keep the agent on loopback: only the API
gateway should listen on the network.

    polder-filesystem-server                       # configuration from the load order
    polder-filesystem-server --config my.yaml --port 7778
"""

# === Environment guards BEFORE any heavy import ===
import os

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_HUB_OFFLINE", "1")

import argparse
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def main(argv: list[str] | None = None) -> None:
    """Parse the command line, load the configuration, and serve until interrupted."""
    parser = argparse.ArgumentParser(description="Filesystem agent server")
    parser.add_argument("--host", default=None, help="Bind address (default: server.host)")
    parser.add_argument("--port", type=int, default=None, help="Port (default: server.port)")
    parser.add_argument(
        "--config",
        "-c",
        default=None,
        help="Configuration file (default: POLDER_FILESYSTEM_CONFIG, then config.yaml, "
        "then config.example.yaml in the agent directory)",
    )
    args = parser.parse_args(argv)

    import uvicorn
    from fastapi import FastAPI

    from polder_agent_filesystem.config import load_config
    from polder_agent_filesystem.logging_config import setup_logging
    from polder_agent_filesystem.pipeline.scheduler import PipelineScheduler
    from polder_agent_filesystem.server.app import create_app
    from polder_agent_filesystem.storage.database import Database

    settings = load_config(args.config)
    logger = setup_logging(settings.logging)
    host = args.host or settings.server.host
    port = args.port or settings.server.port
    if host not in _LOOPBACK:
        logger.warning(
            "Binding to %s, which is not a loopback address: the agent API has no "
            "authentication of its own; expose it only behind the API gateway.",
            host,
        )

    db = Database(settings.storage.database_path)
    db.initialize()

    scheduler = PipelineScheduler(settings, db)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        scheduler.start()
        yield
        scheduler.stop()
        db.close()

    app = create_app(settings, db, scheduler)
    app.router.lifespan_context = lifespan

    logger.info(
        "Starting filesystem agent on %s:%d (config %s, language %s, schedule enabled: %s)",
        host,
        port,
        settings.source_path,
        settings.language,
        settings.schedule.enabled,
    )
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
