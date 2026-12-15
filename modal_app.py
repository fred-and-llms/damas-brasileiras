"""Deploy no Modal:  modal deploy modal_app.py

Sobe o mesmo servidor (server.py + engine Soberana compilada) como web
server na porta 8080 do container. CPU apenas — a engine é NNUE em CPU.
"""
import os
import subprocess

import modal

SOBERANA_COMMIT = "385bd6659cdf9eb29c823c7af0787d188d63738f"

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("g++", "make", "git", "ca-certificates")
    .run_commands(
        "git clone https://github.com/JefteHub/soberana.git /soberana",
        f"cd /soberana && git checkout {SOBERANA_COMMIT} "
        "&& make -C src -j4 ARCH=x86-64-v3 "
        "&& cp src/soberana /usr/local/bin/soberana "
        "&& mkdir -p /usr/src && cp -r /soberana /usr/src/soberana "
        "&& rm -rf /usr/src/soberana/.git",
    )
    .add_local_dir(".", remote_path="/app", copy=True)
)

app = modal.App("damas-brasileiras", image=image)


@app.function(cpu=2.0, memory=1024, timeout=3600)
@modal.concurrent(max_inputs=10)
@modal.web_server(port=8080, startup_timeout=60)
def web():
    env = {
        **os.environ,
        "PORT": "8080",
        "HOST": "0.0.0.0",
        "ENGINE_PATH": "/usr/local/bin/soberana",
        "ENGINE_THREADS": "2",
    }
    subprocess.Popen(["python3", "/app/server.py"], env=env, cwd="/app")
