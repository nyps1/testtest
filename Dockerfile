FROM nginx:alpine

# Cloud Run injects the PORT environment variable (defaults to 8080)
ENV PORT=8080
ENV NGINX_ENVSUBST_FILTER=^PORT$

COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY index.html style.css site-config.js app.js blueprint-3d.js /usr/share/nginx/html/
COPY images/ /usr/share/nginx/html/images/
COPY data/ /usr/share/nginx/html/data/

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
