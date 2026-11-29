FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=caddy:2-alpine /usr/bin/caddy /usr/local/bin/caddy
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/* && python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:${PATH}" OPENBLAS_NUM_THREADS=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY . .
RUN VITE_PRESENTATION_MODE=openai npm run build && mkdir -p logs && chown node:node logs
USER node
EXPOSE 10000
CMD ["bash", "deploy/start.sh"]
