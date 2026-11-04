"""APScheduler wiring for scheduled pipeline runs.

The scheduler is fully optional: with ``schedule.enabled: false`` in the configuration it
never starts, and processing only happens through the ``polder-filesystem-pipeline`` command or
the POST /api/run endpoint, for systems that cannot afford a nightly scan.

The index rebuild always runs in a separate process (``python -m
polder_agent_filesystem.cli.rebuild_index``), never in-process: embedding libraries are not
fork-safe on macOS, and a separate process keeps the server's memory flat.
"""

import asyncio
import logging
import subprocess
import sys
from collections.abc import Coroutine
from pathlib import Path
from typing import Any

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger

from polder_agent_filesystem.config import Settings
from polder_agent_filesystem.pipeline.orchestrator import PipelineOrchestrator
from polder_agent_filesystem.storage.database import Database

logger = logging.getLogger("filesystem.scheduler")

#: Module run as ``python -m`` for the index rebuild.
REBUILD_MODULE = "polder_agent_filesystem.cli.rebuild_index"


def _parse_cron(cron_str: str) -> dict[str, str]:
    """Parse a 5-field cron string ('0 1 * * *') into CronTrigger kwargs."""
    parts = cron_str.strip().split()
    if len(parts) != 5:
        raise ValueError(f"Invalid cron expression: {cron_str}")
    return {
        "minute": parts[0],
        "hour": parts[1],
        "day": parts[2],
        "month": parts[3],
        "day_of_week": parts[4],
    }


def rebuild_command(
    config_path: str | Path | None = None, extra_args: list[str] | None = None
) -> list[str]:
    """Command line of the index rebuild subprocess.

    ``config_path`` is passed on as ``--config`` so the subprocess loads exactly the
    configuration of its parent; without it the subprocess applies the normal load order.
    """
    cmd = [sys.executable, "-m", REBUILD_MODULE]
    if config_path:
        cmd += ["--config", str(config_path)]
    return cmd + list(extra_args or [])


def run_rebuild_subprocess(
    config_path: str | Path | None = None, extra_args: list[str] | None = None
) -> int:
    """Run the index rebuild synchronously in a separate process (fork-safety)."""
    proc = subprocess.run(rebuild_command(config_path, extra_args), check=False)
    return proc.returncode


class PipelineScheduler:
    """Schedules pipeline runs on the configured cron (when enabled)."""

    def __init__(self, settings: Settings, db: Database):
        self.settings = settings
        self.db = db
        self.scheduler = AsyncIOScheduler()
        self._orchestrator = PipelineOrchestrator(settings, db)
        self._running = False
        # Strong references to fire-and-forget tasks: the event loop only keeps
        # weak ones, so an unreferenced task can be garbage-collected mid-run.
        self._background: set[asyncio.Task[None]] = set()

    def spawn(self, coro: Coroutine[Any, Any, None]) -> asyncio.Task[None]:
        """Run ``coro`` as a background task that stays referenced until it finishes."""
        task = asyncio.create_task(coro)
        self._background.add(task)
        task.add_done_callback(self._background.discard)
        return task

    @property
    def is_running(self) -> bool:
        return self._running

    async def run_pipeline_job(self) -> None:
        """Run the pipeline off-thread, then rebuild dirty shards in a subprocess."""
        if self._running:
            logger.warning("Pipeline already running; skipping this trigger")
            return
        self._running = True
        try:
            result = await asyncio.to_thread(self._orchestrator.run)
            logger.info("Scheduled run finished: %s (%s)", result.status, result.partition_line())
            if result.status == "done" and self.settings.research.auto_rebuild_index_after_pipeline:
                await self._rebuild_index_in_subprocess()
        except Exception:
            logger.error("Scheduled pipeline run failed", exc_info=True)
        finally:
            self._running = False

    async def _rebuild_index_in_subprocess(self) -> None:
        cmd = rebuild_command(self.settings.source_path or None)
        logger.info("Rebuilding FAISS shards in a subprocess: %s", " ".join(cmd))
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await proc.communicate()
            if proc.returncode == 0:
                logger.info(
                    "Shard rebuild done: %s",
                    (stdout or b"").decode(errors="replace").strip()[-500:],
                )
            else:
                logger.error(
                    "Shard rebuild failed (exit %d): %s",
                    proc.returncode,
                    (stderr or b"").decode(errors="replace").strip()[-500:],
                )
        except Exception:
            logger.error("Could not start the rebuild subprocess", exc_info=True)

    def start(self) -> None:
        """Start the scheduler, but only when schedule.enabled is true."""
        if not self.settings.schedule.enabled:
            logger.info(
                "Scheduler disabled in the configuration (schedule.enabled: false); "
                "manual runs only (polder-filesystem-pipeline or POST /api/run)"
            )
            return
        cron_kwargs = _parse_cron(self.settings.schedule.cron)
        self.scheduler.add_job(
            self.run_pipeline_job,
            trigger=CronTrigger(**cron_kwargs),
            id="pipeline_run",
            name="Filesystem document pipeline",
            replace_existing=True,
        )
        self.scheduler.start()
        logger.info("Scheduler started: %s", self.settings.schedule.cron)

        if self.settings.schedule.run_on_startup:
            logger.info("run_on_startup=true: pipeline starting now")
            self.spawn(self.run_pipeline_job())

    def stop(self) -> None:
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)
            logger.info("Scheduler stopped")
