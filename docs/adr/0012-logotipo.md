# 0012. Logotipo enviado pela Administração

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

O logotipo é enviado em Administração, Identidade visual, e pode ser trocado ou removido a qualquer momento. Sem envio, o sistema mostra "CSD BR".

- Aparece no menu, na tela de entrada e nos relatórios em PDF.
- A tela aceita PNG, JPEG, WebP e SVG e converte para PNG no navegador. O servidor só aceita PNG, confere o conteúdo e monta outro arquivo só com a imagem. Metadados e qualquer sobra são descartados.
- Trocar e remover exigem perfil de administrador e confirmação de identidade. Os dois ficam na trilha.
- A imagem é pública dentro da rede, porque a tela de entrada aparece antes da sessão.
- Fica no banco, em uma única linha, e entra no backup do banco. **Não** entra na cópia de configuração em JSON.

## Alternativa descartada

Guardar o SVG original: pode conter script. Guardar no S3: a tela de entrada passaria a depender dele.
