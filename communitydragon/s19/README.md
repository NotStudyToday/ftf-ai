# 云顶之弈 S19（Prismatic Tour）本地归档

- `tft-client-19.1.0/`　[CommunityDragon 独立 TFT 客户端导出](https://explore.communitydragon.org/tft/19.1.0/)。源元数据标记为 Windows PBE，构建号 6045507。文件列表在 `cdragon/files.exported.txt`，共 213,631 条，包含 S19 专用资源、客户端本地化文本、共享资源、音频及配置。
- `raw-16.24/`　[CommunityDragon League RAW 16.24](https://raw.communitydragon.org/16.24/) 中路径明确关联 S19 的客户端素材及源索引。此版本的旧 TFT 综合 JSON 仅包含至 S18。
- `riot-ddragon-16.24.1/16.24.1/`　[Riot 官方数据包](https://ddragon.leagueoflegends.com/cdn/dragontail-16.24.1.tgz) 中名称以 `tft-` 开头的 TFT 数据表和资源目录。S19 表在 `data/<语言>/`，图片在 `img/tft-*/`。

已核对 26,673 个独立客户端文件，覆盖 S19 专用目录、文件名明确关联 S19 的补充资源、客户端 JSON 与配置。已核对 Riot 包中的 3,347 个文件，其中有 24 个语言版本、每种语言 13 张数据表。

客户端文件分批写入 `client-*-manifest.tsv`。每条完成记录含相对路径和字节数，`status` 为 `ok` 时表示文件已写入。下载进度和全量校验见 `client-mirror-job.log`，异常输出见 `client-mirror-errors.log`。正式服中文资料见 `data/zh_CN/` 和 `data/zh_TW/`。

续传 CommunityDragon 客户端归档时，在此目录运行 `python download.py client`。脚本使用 Python 的 `requests`，会跳过已落盘的文件并重试缺失文件。请让已启动的下载进程结束后再运行。运行 `python download.py verify` 可重新核对客户端源清单与本地文件。
