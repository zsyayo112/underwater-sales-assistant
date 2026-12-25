# 魔搭创空间和自己的服务器都用这一份，端口固定 7860。Key 在运行时用环境变量给，不进镜像
FROM node:22-slim AS build
WORKDIR /app
# 国内构建时官方源可能很慢，换成镜像源；装的东西对不对，由 package-lock.json 里的校验值保证
ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY package.json package-lock.json ./
RUN npm ci --registry=$NPM_REGISTRY --no-audit --no-fund
COPY . .
RUN npm run build && cp -r .next/static .next/standalone/.next/ && mkdir -p public && cp -r public .next/standalone/

FROM node:22-slim
WORKDIR /app
# NEXT_MANUAL_SIG_HANDLE：重新部署时由我们自己收尾，先把在途的几块存好再退
# 数据库放容器自己的盘（DATA_DIR），定时拷到魔搭能留下来的网络盘（BACKUP_DIR），原因见 src/server/backup.ts
ENV NODE_ENV=production PORT=7860 HOSTNAME=0.0.0.0 NEXT_MANUAL_SIG_HANDLE=true DATA_DIR=/app/.data BACKUP_DIR=/mnt/workspace
COPY --from=build /app/.next/standalone ./
EXPOSE 7860
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
