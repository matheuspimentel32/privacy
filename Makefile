.PHONY: dev test check e2e image
# Sobe tudo: banco, arquivos, IdP de desenvolvimento, servidor e tela.
dev:
	npm run dev
test:
	npm test
check:
	npm run typecheck && npm run lint && npm test && npm run audit:deps
e2e:
	npm run build && npm run e2e
image:
	docker build --target app -t csd-privacy:local . && docker build --target migrate -t csd-privacy-migrate:local .
