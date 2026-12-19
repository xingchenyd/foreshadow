"""Local input/output rules shared by benchmark commands. No model-selected filenames."""
import re
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def workspace():
    cwd = Path.cwd().resolve(strict=True)
    if cwd == cwd.parent or cwd.is_relative_to(ROOT):
        raise ValueError('Use a dedicated scratch directory outside the repository')
    return cwd


def child(parent, name):
    if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9_.-]{0,95}', name):
        raise ValueError('Expected a single plain filename')
    if name.endswith('.') or re.fullmatch(r'(?:con|prn|aux|nul|com\d|lpt\d)', name.split('.')[0], re.I):
        raise ValueError('Reserved filename')
    base = parent.resolve(strict=True)
    p = base / name
    try:
        mode = p.lstat()
    except FileNotFoundError:
        return p
    if stat.S_ISLNK(mode.st_mode) or getattr(mode, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError('Linked fixture or destination')
    if p.resolve(strict=True).parent != base:
        raise ValueError('Unexpected parent directory')
    return p


def read_local(parent, name, cap=6_000_000):
    p = child(parent, name)
    if not p.is_file() or p.stat().st_size > cap:
        raise ValueError('Unknown or oversized fixture')
    with p.open('rb') as f:
        data = f.read(cap + 1)
    if len(data) > cap:
        raise ValueError('Oversized data')
    return data


def destination(name):
    p = child(workspace(), name)
    if p.exists() and (not p.is_dir() or any(p.iterdir())):
        raise ValueError('Output directory must be empty or new')
    return p


def validate_answers(replies, case):
    if (not isinstance(replies, list) or not all(isinstance(x, str) for x in replies)
            or len(replies) > (3 if case.startswith('T') else 2)
            or sum(len(x) for x in replies) > 400_000):
        raise ValueError('Invalid response array')
