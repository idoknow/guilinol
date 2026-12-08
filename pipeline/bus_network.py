"""IDOK-1165：世界步骤——从 roads/graph.json.gz 抽出公交车队用的小路网 roads/bus-net.json.gz。

逻辑在 scripts/build-bus-network.mjs（复用 lib/traffic-core 的线路匹配，浏览器、rt、构建同一份），
这里只负责在世界步骤里调用它。只读世界目录和本仓库文件；输出确定（固定顺序、gzip 无时间戳）；可重入（覆盖同一文件）。

    uv run python pipeline/bus_network.py <world>
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit('usage: bus_network.py <world>')
    world = Path(sys.argv[1]).resolve()
    if not (world / 'roads' / 'graph.json.gz').is_file():
        raise SystemExit(f'{world}/roads/graph.json.gz 不存在')
    subprocess.run(['node', str(ROOT / 'scripts' / 'build-bus-network.mjs'), str(world)], cwd=ROOT, check=True)


if __name__ == '__main__':
    main()
