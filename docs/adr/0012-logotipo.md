# 0012. Logotipo e símbolo enviados pela Administração

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

As imagens são enviadas em Administração, Identidade visual, e podem ser trocadas ou removidas a qualquer momento. Sem envio, o sistema mostra só "CSD Privacy": ele pode ser usado por qualquer empresa.

- **Logotipo completo:** tela de entrada e relatórios em PDF. O nome é azul-escuro, por isso pede fundo claro.
- **Símbolo:** menu, também recolhido, e aba do navegador. Lê bem sobre o azul e em tamanho pequeno.
- Sem símbolo, o menu usa o logotipo completo.
- A tela aceita PNG, JPEG, WebP e SVG e converte para PNG no navegador. O servidor só aceita PNG, confere o conteúdo e monta outro arquivo só com a imagem. Metadados e qualquer sobra são descartados.
- Trocar e remover exigem perfil de administrador e confirmação de identidade. Os dois ficam na trilha.
- A imagem é pública dentro da rede, porque a tela de entrada aparece antes da sessão.
- Ficam no banco, uma linha para cada, e entram no backup do banco. **Não** entram na cópia de configuração em JSON.

## Alternativa descartada

Guardar o SVG original: pode conter script. Guardar no S3: a tela de entrada passaria a depender dele.
