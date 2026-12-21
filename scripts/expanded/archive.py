"""Build and test the dependency-free, public counter archive. Use a new output path."""
from hashlib import sha256
import io
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[2]
FILES = ['LICENSE', 'scripts/swe-views.json', 'desktop/context-policy.cjs',
         'desktop/linked-passages.cjs', 'site/trials-data.js', 'docs/EXPANDED.md']
# Explicit lists keep private data, paths and locally generated fixtures out.
for folder, ext, names in [
    ('scripts/expanded', 'cjs', '''recount report report.test compare overview site live threads adjacent repair-study
        retained briefs chinese speech navigation tables history recall preparation grounding
        checklists meetings han news linked'''),
    ('scripts/expanded', 'json', 'selection quality quality-additional tables tables-next repairs'),
    ('scripts/expanded', 'md', 'PROTOCOL CHINESE TABLES NEWS LINKS GROUNDING MEETINGS RECALL CHECKLISTS HAN'),
    ('scripts/verified', 'cjs', 'scans searches mini replay localization references'),
    ('scripts/verified', 'md', 'MIXED READS'),
    ('scripts/verified', 'json', 'selection remaining lite'),
    ('docs', 'json', '''expanded-summary expanded-turns grounding checklists han history-routing linked
        lite-counts lite-times meetings mini-gemini mini-gpt news preparation-before preparation recall
        remaining-counts remaining-times search-ranks search-scans search-scans-fast source-references
        source-windows verified-counts verified-times'''),
]:
    FILES.extend(f'{folder}/{name}.{ext}' for name in names.split())

INTRO = """Foreshadow Agent 0.12.0 · Public results / 公开基准与用量复核

解压后进入本目录。用 Node.js 22.13 或更高版本运行下列命令。无需安装其他依赖或登录账号。
Extract and run from this directory using Node.js 22.13 or later. No package install or sign-in is needed.

node scripts/expanded/recount.cjs
node --test scripts/expanded/report.test.cjs

加上 --verbose 可查看分项统计。docs/EXPANDED.md 包括方法、适用范围和局限。
本包用公开计数重新计算各组结果、区间及官网数据。它不包含原始问答，无法重新评分，也不会调用模型。
Add --verbose to the first command to see each table. See docs/EXPANDED.md for methods and limitations.
The checks recalculate totals, intervals and the Markdown and website projections from public counters. Re-grading requires
the original runs. This bundle contains no model responses and the checks make no provider requests.

完整代码及重新采集步骤 / Full code and instructions for new runs (uses provider quota)
https://github.com/xingchenyd/foreshadow/tree/agent-v0.12.0
"""


def package():
    files = FILES
    assert len(files) == len(set(files))
    contents = {'README.txt': INTRO.encode()}
    for name in files:
        src = (ROOT / name).resolve(strict=True)
        if src != ROOT / name or not src.is_file():
            raise ValueError(name)
        contents[name] = src.read_bytes().replace(b'\r\n', b'\n')
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as archive:
        for name, content in sorted(contents.items()):
            archive.writestr(ZipInfo(name), content, compress_type=ZIP_DEFLATED, compresslevel=7)
    with ZipFile(buf) as archive, tempfile.TemporaryDirectory(prefix='foreshadow-recount-') as work:
        assert archive.testzip() is None
        archive.extractall(work)
        for name, content in contents.items():
            assert (Path(work) / name).read_bytes() == content
        subprocess.run(['node', '--test', 'scripts/expanded/report.test.cjs'], cwd=work, check=True)
        subprocess.run(['node', 'scripts/expanded/recount.cjs'],
                       cwd=work, check=True)
    return buf.getvalue()


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('Pass a new .zip output path outside the checkout')
    target = Path(sys.argv[1]).resolve()
    trailer = target.with_suffix('.zip.sha256')
    if target.is_relative_to(ROOT) or target.suffix != '.zip' or target.exists() or trailer.exists():
        sys.exit('Choose a new .zip name outside the checkout')
    data = package()
    with target.open('xb') as out:
        out.write(data)
    result = sha256(target.read_bytes()).hexdigest()
    assert result == sha256(data).hexdigest()
    with trailer.open('x', encoding='ascii', newline='\n') as out:
        out.write(result + '  ' + target.name + '\n')
    print(result, len(data), target.name)
