# LibreOffice, headless, for `npm run test:office` (excel LLD §12.6).
FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends libreoffice-calc-nogui \
  && rm -rf /var/lib/apt/lists/*
