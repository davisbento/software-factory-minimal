FROM node:22-alpine AS dependencies

WORKDIR /app
COPY mcp/package*.json ./
RUN npm ci

FROM dependencies AS build

COPY mcp/ .
RUN npm run build

FROM node:22-alpine AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
WORKDIR /app

COPY --from=build /app ./

EXPOSE 3001
CMD ["npm", "start"]
