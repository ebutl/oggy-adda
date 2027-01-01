FROM node:24-trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg tini \
    && ffmpeg -hide_banner -encoders 2>/dev/null | grep -q libx264 \
    && ffmpeg -hide_banner -protocols 2>/dev/null | grep -q rtmps \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/var/data/oggy
COPY package.json server.js container.js ./
COPY studio ./studio
COPY public ./public
COPY clips ./clips
RUN set -e; for f in *.js studio/*.js public/*.js; do node --check "$f"; done \
    && node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; new DatabaseSync(':memory:').close()"

EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","container.js"]
