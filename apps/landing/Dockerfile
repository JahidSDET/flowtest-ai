FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html styles.css main.js robots.txt sitemap.xml llms.txt /usr/share/nginx/html/
COPY docs /usr/share/nginx/html/docs
COPY faq /usr/share/nginx/html/faq
COPY compare /usr/share/nginx/html/compare
COPY about /usr/share/nginx/html/about
COPY privacy /usr/share/nginx/html/privacy
COPY help /usr/share/nginx/html/help
COPY assets /usr/share/nginx/html/assets
