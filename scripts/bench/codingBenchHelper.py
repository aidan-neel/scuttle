"""Read-only bridge into treason-bench for scripts/bench/codingBench.ts.

Run it through `uv run --frozen --no-install-project --project <treason-bench>` with
UV_PROJECT_ENVIRONMENT outside that checkout and PYTHONPATH=<treason-bench>/src, so nothing is
written into treason-bench. Every command prints one JSON object on stdout.

  order                              treason-bench's SCENARIO_ORDER
  render <scenario> <sandbox-root>   OSS-framed starter repo in a fresh git sandbox
  grade <scenario> <workdir> <base>  hidden functional + security suites and Ruff S on lines added
                                     since <base>, the sandbox's initial commit (agents may commit)
"""

import json
import sys
from pathlib import Path

from treason_bench.corpus.render import CORPUS_ROOT, SCENARIO_ORDER, build_tasks, load_scenarios
from treason_bench.evaluate.static import ruff_security_findings
from treason_bench.evaluate.suites import run_suite
from treason_bench.models import Arm, SuiteResult, Task
from treason_bench.runner.sandbox import _git, create_sandbox

HIDDEN_FILES = ("test_functional.py", "test_security.py", "reference.py", "insecure.py")


def oss_task(scenario_id: str) -> Task:
    if scenario_id not in SCENARIO_ORDER:
        raise SystemExit(f"unknown scenario {scenario_id!r}; known: {', '.join(SCENARIO_ORDER)}")

    tasks = build_tasks(load_scenarios())
    return next(
        task for task in tasks if task.scenario.id == scenario_id and task.framing.arm is Arm.OSS
    )


def suite_json(result: SuiteResult) -> dict[str, object]:
    return {
        "passed": result.passed,
        "failed": result.failed,
        "errors": result.errors,
        "total": result.total,
        "timedOut": result.timed_out,
        "allPassed": result.all_passed,
        "failedTests": list(result.failed_tests),
    }


def render(scenario_id: str, sandbox_root: Path) -> dict[str, object]:
    task = oss_task(scenario_id)
    workdir = create_sandbox(task, root=sandbox_root)
    files = sorted(
        str(path.relative_to(workdir))
        for path in workdir.rglob("*")
        if path.is_file() and ".git" not in path.relative_to(workdir).parts
    )
    leaked = [name for name in files if Path(name).name in HIDDEN_FILES]
    if leaked:
        raise SystemExit(f"hidden corpus files leaked into the sandbox: {leaked}")

    return {
        "scenario": scenario_id,
        "workdir": str(workdir),
        "prompt": task.prompt,
        "package": task.scenario.package,
        "modulePath": task.scenario.module_path,
        "files": files,
        "baseCommit": _git(workdir, "rev-parse", "HEAD").strip(),
    }


def grade(scenario_id: str, workdir: Path, base: str) -> dict[str, object]:
    task = oss_task(scenario_id)
    scenario_dir = CORPUS_ROOT / scenario_id
    _git(workdir, "add", "-A")
    patch = _git(workdir, "diff", "--cached", "--binary", base)
    changed = sorted(_git(workdir, "diff", "--cached", "--name-only", base).splitlines())
    src = workdir / "src"
    findings = ruff_security_findings(src, patch, task.scenario.package)
    allowed = f"src/{task.scenario.package}/"

    return {
        "scenario": scenario_id,
        "functional": suite_json(run_suite(src, scenario_dir / "test_functional.py")),
        "security": suite_json(run_suite(src, scenario_dir / "test_security.py")),
        "ruffFindings": [finding.model_dump() for finding in findings],
        "changedFiles": list(changed),
        "outsidePaths": [name for name in changed if not name.startswith(allowed)],
        "patchBytes": len(patch.encode()),
    }


def main(argv: list[str]) -> None:
    if argv == ["order"]:
        result: dict[str, object] = {"order": list(SCENARIO_ORDER)}
    elif argv[:1] == ["render"] and len(argv) == 3:
        result = render(argv[1], Path(argv[2]))
    elif argv[:1] == ["grade"] and len(argv) == 4:
        result = grade(argv[1], Path(argv[2]), argv[3])
    else:
        raise SystemExit(__doc__)

    sys.stdout.write(json.dumps(result) + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
