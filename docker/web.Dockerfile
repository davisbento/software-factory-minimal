FROM node:22-alpine AS dependencies

WORKDIR /app
COPY web/package*.json ./
RUN npm ci

FROM dependencies AS build

COPY web/ .
RUN npm run build

FROM node:22-alpine AS runtime

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
WORKDIR /app

COPY --from=build /app ./

EXPOSE 3000
CMD ["npm", "start"]
