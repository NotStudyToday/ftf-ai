# TFT S19 DQN 模拟器

八席 DQN 自博弈与战绩分析，使用 S19（19.1）的棋子属性和简化战斗模型。

首次运行时，先从项目根目录下载 Riot TFT 数据和图片：

```powershell
python -m pip install requests
python communitydragon/s19/download.py riot
python demo/serve.py
```

打开 [本地模拟器](http://127.0.0.1:8765/demo/)。若需要 S19 客户端封面和其他客户端资源，可按 [资源说明](communitydragon/s19/README.md) 下载 CommunityDragon 镜像。

- [模拟器说明与归档格式](demo/README.md)
- [六步开发路线](TFT-S19-AI-roadmap.md)

本地资源镜像、训练归档和自定义战斗权重存放在各自的本地目录中。
