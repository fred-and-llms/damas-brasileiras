# Imagem única para Cloud Run, Modal ou qualquer host de container.
# A engine Soberana (GPL-3.0) é compilada de um commit fixo e roda como
# processo separado; o código-fonte dela vai na imagem em /usr/src/soberana.
FROM python:3.12-slim AS engine-build
ARG SOBERANA_COMMIT=385bd6659cdf9eb29c823c7af0787d188d63738f
ARG ARCH=x86-64-v3
RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ make git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN git clone https://github.com/JefteHub/soberana.git /soberana \
 && cd /soberana && git checkout "$SOBERANA_COMMIT" \
 && sed -i 's/#include <cstdio>/#include <cstdio>\n#include <algorithm>/' src/main.cpp \
 && make -C src -j"$(nproc)" ARCH="$ARCH" \
 && rm -rf /soberana/.git

FROM python:3.12-slim
ENV PORT=8080 HOST=0.0.0.0 ENGINE_PATH=/usr/local/bin/soberana ENGINE_THREADS=2 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY --from=engine-build /soberana/src/soberana /usr/local/bin/soberana
COPY --from=engine-build /soberana /usr/src/soberana
COPY server.py ./
COPY static ./static
RUN useradd --create-home app && chown -R app:app /app
USER app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python3 -c "import os,urllib.request; urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('PORT','8080')}/api/health\", timeout=4)"
CMD ["python3", "server.py"]
