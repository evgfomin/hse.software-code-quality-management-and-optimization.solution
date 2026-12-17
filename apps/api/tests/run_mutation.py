"""Запуск mutmut для обработчиков FastAPI без изменения исходников приложения."""

import ast
import shutil
import subprocess
import tempfile
import tomllib
from pathlib import Path


def register_routes(source: str) -> str:
    """mutmut пропускает функции с декораторами. В копии применяем @router после def."""
    lines = source.splitlines(keepends=True)
    for node in reversed(ast.parse(source).body):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        if not node.decorator_list:
            continue
        route = node.decorator_list[0]
        registration = ast.unparse(route)
        if len(node.decorator_list) != 1 or not registration.startswith("router."):
            raise ValueError(f"Неизвестный декоратор у {node.name}")
        lines.insert(node.end_lineno, f"\n{node.name} = {registration}({node.name})\n")
        del lines[route.lineno - 1 : route.end_lineno]
    return "".join(lines)


def main():
    api = Path(__file__).resolve().parents[1]
    config = tomllib.loads((api / "pyproject.toml").read_text(encoding="utf-8"))["tool"]["mutmut"]
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        shutil.copytree(api / "app", work / "app", ignore=shutil.ignore_patterns("__pycache__"))
        for path in config["only_mutate"]:
            module = work / path
            module.write_text(register_routes(module.read_text(encoding="utf-8")), encoding="utf-8")

        for path in ["pyproject.toml", "tests", *config["also_copy"]]:
            (work / path).symlink_to(api / path)
        subprocess.run(["mutmut", "run", "--max-children", "4"], cwd=work, check=True)
        subprocess.run(["mutmut", "export-cicd-stats"], cwd=work, check=True)
        shutil.copytree(work / "mutants", api / "mutants", dirs_exist_ok=True)


if __name__ == "__main__":
    main()
