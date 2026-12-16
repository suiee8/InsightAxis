FROM cgr.dev/chainguard/wolfi-base@sha256:cfff18f50a493b2187d38f35387a4ba2c906ecbc9fc80c3434fdb526837ed063 AS ingress
RUN apk add --no-cache nginx-mainline
COPY deploy/ingress.conf deploy/ingress.sh /
USER 1000:1000
ENTRYPOINT ["/bin/sh", "/ingress.sh"]

FROM cgr.dev/chainguard/wolfi-base@sha256:cfff18f50a493b2187d38f35387a4ba2c906ecbc9fc80c3434fdb526837ed063 AS egress
RUN apk add --no-cache python-3.13
USER 65534:65534
