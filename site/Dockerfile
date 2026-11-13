FROM nginx:1.27-alpine
RUN mkdir /downloads && rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/site.conf
COPY index.html descargar.html /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
