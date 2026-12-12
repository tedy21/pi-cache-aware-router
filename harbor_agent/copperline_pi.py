"""Harbor agent: Harbor's own Pi adapter, pinned to Pi 1.8.0, with the Copperline router loaded.

    harbor run -a harbor_agent.copperline_pi:CopperlinePi -m copperline/auto --env-file .env ...

What this adds to harbor.agents.installed.pi.Pi, and nothing else:
  1. Pins Pi to 1.8.0 (the version the router is built and tested on), unless --agent-version overrides it.
  2. Uploads the router (src/, policy/, the one runtime dependency yaml) to /opt/copperline in the task
     environment, read-only for the agent user.
  3. Adds `--extension /opt/copperline/src/index.ts` to the pi command, through build_cli_flags().
  4. Sets ROUTER_TRACE_DIR inside Harbor's agent logs dir, so decision traces and the receipt come back
     with the trial (jobs/<job>/<trial>/agent/copperline-traces/).
  5. Passes the provider keys the router needs (an allow-list of names) from Harbor's environment,
     which --env-file fills, into the pi process only. Values are never logged or written to the job
     config; Harbor's --ae would put them on the command line and into config.json.

The same agent runs all three configurations, so A, B and Best share one Pi, one install and one
trace format:
  Best  -m copperline/auto                 router picks the model per call
  A     -m <strongest model, provider/id>  router loaded but not selected: Pi stays on that model
  B     -m <cheapest model, provider/id>   same, cheapest model
"""

from __future__ import annotations

import os
import shlex
from pathlib import Path, PurePosixPath
from typing import Any, override

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment

PI_VERSION = "1.8.0"
REPO_ROOT = Path(__file__).resolve().parent.parent
REMOTE_ROOT = PurePosixPath("/opt/copperline")
EXTENSION = REMOTE_ROOT / "src" / "index.ts"
TRACE_SUBDIR = "copperline-traces"

# Key names only. Which ones exist depends on .env; missing ones are simply not passed.
KEY_NAMES = (
    "NVIDIA_API_KEY",
    "OPENROUTER_API_KEY",
    "GEMINI_API_KEY",
    "GEMINI_API_KEY_P2",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
)

UPLOADS = (
    ("src", "src"),
    ("policy", "policy"),
    ("node_modules/yaml", "node_modules/yaml"),
)


class CopperlinePi(Pi):
    def __init__(self, *args: Any, version: str | None = None, **kwargs: Any) -> None:
        super().__init__(*args, version=version or PI_VERSION, **kwargs)

    @staticmethod
    @override
    def name() -> str:
        return "copperline-pi"

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await super().install(environment)
        await self._upload_router(environment)

    async def _upload_router(self, environment: BaseEnvironment) -> None:
        root = shlex.quote(REMOTE_ROOT.as_posix())
        await self.exec_as_root(environment, command=f"rm -rf {root} && mkdir -p {root}")
        for local, remote in UPLOADS:
            source = REPO_ROOT / local
            if not source.is_dir():
                raise FileNotFoundError(f"router upload: {source} is missing (run npm ci)")
            await environment.upload_dir(source, (REMOTE_ROOT / remote).as_posix())
        # Readable by every user, writable by none but root: Pi cannot change the router it runs.
        await self.exec_as_root(
            environment,
            command=f"chown -R root:root {root} && chmod -R a+rX,go-w {root}",
        )

    @override
    def build_cli_flags(self) -> str:
        flags = super().build_cli_flags()
        extension = f"--extension {shlex.quote(EXTENSION.as_posix())}"
        return f"{extension} {flags}".strip()

    def _router_env(self) -> dict[str, str]:
        env = {"ROUTER_TRACE_DIR": (self.environment_logs_dir / TRACE_SUBDIR).as_posix()}
        for name in KEY_NAMES:
            value = os.environ.get(name)
            if value:
                env[name] = value
        return env

    @override
    async def exec_as_agent(
        self,
        environment: BaseEnvironment,
        command: str,
        env: dict[str, str] | None = None,
        cwd: str | None = None,
        timeout_sec: int | None = None,
    ) -> Any:
        # Pi.run() is the only caller that passes env (the pi command itself). Install and setup
        # steps get no keys.
        if env is not None:
            env = {**self._router_env(), **env}
            # Opt in only for Best. A and B keep Pi's original tool declarations; extensions
            # must not remove tools from the parent context in session_start.
            if "--model copperline/auto" in command:
                env["COPPERLINE_SUBTASKS"] = "1"
            trace_dir = shlex.quote(env["ROUTER_TRACE_DIR"])
            command = f"mkdir -p {trace_dir} && {command}"
        return await super().exec_as_agent(
            environment, command=command, env=env, cwd=cwd, timeout_sec=timeout_sec
        )
