FROM nginx:1.27-alpine
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/site.conf
COPY index.html 404.html robots.txt sitemap.xml llms.txt favicon.ico /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
