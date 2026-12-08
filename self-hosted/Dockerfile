FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN npm install --global pnpm@11.25.0 && pnpm install --frozen-lockfile
COPY . .
ENV PLANNER_SELF_HOSTED=true
RUN node scripts/run-framework.mjs build
ENV BIND_HOST=0.0.0.0 PORT=3180 PLANNER_DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3180
CMD ["node","self-hosted/server.mjs"]
