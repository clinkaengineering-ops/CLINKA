# ---- Stage 0: LibreDWG (DWG → DXF for the structural assistant) ----
# Built from the official release, checked against its published SHA-256.
# GPL-3.0: we run it as a separate program on our own server.
FROM alpine:3.21 AS libredwg
ARG LIBREDWG_VERSION=0.15.9622
ARG LIBREDWG_SHA256=f0c30ee09ab512675afed15bd0e01b544ecc668ab1ce693a175bdca905340534
# If this build ever fails, the site still deploys: /out stays empty and the
# app answers DWG uploads with "save it as DXF" (HTTP 503) instead.
# pkgconf, python3: LibreDWG's configure stops without pkg-config and without a Python
# interpreter, even with the bindings disabled (found by the "Server image" check)
RUN apk add --no-cache build-base curl xz pkgconf python3
WORKDIR /src
RUN mkdir -p /out && ( \
    curl -fsSL -o libredwg.tar.xz "https://github.com/LibreDWG/libredwg/releases/download/${LIBREDWG_VERSION}/libredwg-${LIBREDWG_VERSION}.tar.xz" \
 && echo "${LIBREDWG_SHA256}  libredwg.tar.xz" | sha256sum -c - \
 && tar -xJf libredwg.tar.xz --strip-components=1 \
 && ./configure --disable-bindings --disable-python --disable-shared --enable-static --disable-docs \
 && make -j"$(nproc)" -C src \
 && make -j"$(nproc)" -C programs dwg2dxf \
 && strip programs/dwg2dxf \
 && ./programs/dwg2dxf --version \
 && cp programs/dwg2dxf /out/ \
 ) || echo "WARNING: LibreDWG build failed — DWG upload will be unavailable"
# The DWG writer (DXF → DWG, for downloading the structural sheets as DWG). A step of its own, after dwg2dxf is
# safely in /out: if it does not build, the site only loses the DWG download (the DXF download stays).
RUN ( make -j"$(nproc)" -C programs dxf2dwg \
 && strip programs/dxf2dwg \
 && cp programs/dxf2dwg /out/ \
 ) || echo "WARNING: dxf2dwg was not built — DWG download will be unavailable"

# ---- Stage 1: Build ----
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./prisma.config.ts

# `prisma generate` (npm's postinstall, and the build) reads DATABASE_URL from
# prisma.config.ts without connecting. The host may pass the real one as a
# build argument; without it a placeholder lets the image build anywhere
# (this stage only: the final image gets its DATABASE_URL at run time).
ARG DATABASE_URL
ENV DATABASE_URL=${DATABASE_URL:-postgresql://build:build@localhost:5432/build}

RUN npm ci

COPY . .

# Runs: prisma generate && tsc
RUN npm run build

# ---- Stage 2: Production ----
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV UPLOAD_DIR=/app/uploads

RUN mkdir -p /app/uploads
VOLUME ["/app/uploads"]

COPY package*.json ./
# --ignore-scripts: skip postinstall's `prisma generate` here —
# we already generated the client in the builder stage and copy it below
RUN npm ci --omit=dev --ignore-scripts

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/src/generated ./src/generated
COPY --from=builder /app/scripts ./scripts
COPY --from=libredwg /out/ /opt/libredwg/
ENV DWG2DXF_PATH=/opt/libredwg/dwg2dxf
ENV DXF2DWG_PATH=/opt/libredwg/dxf2dwg

EXPOSE 5000

CMD ["npm", "run", "start:prod"]