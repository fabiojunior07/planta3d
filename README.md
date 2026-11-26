# Planta 3D

Anexe a planta baixa (DXF ou PDF vetorial) e gere um 3D interativo. Tudo roda no navegador, sem servidor: os arquivos não saem do computador de quem usa.

## Como funciona
1. **Arquivos**: arraste um ou mais DXF/PDF (um por pavimento, ou um DXF com todas as plantas). DWG precisa ser convertido antes (AutoCAD → Salvar como DXF, ou ODA File Converter, grátis).
2. **Conferência**: o app detecta sozinho:
   - escala/unidade;
   - qual camada (DXF) ou cor (PDF) é parede;
   - cada planta da prancha;
   - portas, janelas e passagens;
   - o alinhamento entre pavimentos.

   Você confere e corrige:
   - clique num vão para mudar o tipo, o peitoril ou a altura (Delete remove);
   - "Ver prancha inteira" escolhe outra planta;
   - "Mover planta" ajusta o alinhamento;
   - defina nível, pé-direito e cobertura de cada pavimento.
3. **3D**: gera o modelo. "Baixar 3D (HTML)" salva um arquivo único (~25 KB) que abre em qualquer navegador e pode ser enviado ao cliente.

## Requisitos da planta
- Paredes **preenchidas** (hachura sólida no DXF, ou preenchimento no PDF). Paredes só em linhas ainda não são reconhecidas.
- PDF precisa ser vetorial (plotado do CAD), não escaneado.
- Vãos são detectados entre pontas de parede, em qualquer ângulo.

## Rodar no PC (desenvolvimento)
```
node tools/serve.js
```
Abre em http://localhost:5173/planta3d/.

## Publicar online (grátis)
A pasta `planta3d` é um site estático. Basta subir a pasta (só `index.html`, `css/` e `js/`) em:
- **Netlify Drop** (app.netlify.com/drop): arrastar a pasta e pronto.
- **Cloudflare Pages** ou **GitHub Pages**: também gratuitos.

As bibliotecas three.js e pdf.js vêm de CDN público.

## Arquivos
| Arquivo | Função |
|---|---|
| `js/dxf.js` | leitura de DXF (blocos, hachuras, polilinhas, arcos, textos) |
| `js/pdf.js` | leitura de PDF vetorial via pdf.js |
| `js/detect.js` | escala, paredes, plantas, vãos, alinhamento |
| `js/model.js` | lajes, alturas, telhados (4 águas, 2 águas, laje, platibanda) |
| `js/viewer.js` | visualizador three.js (o mesmo usado no HTML exportado) |
| `js/app.js` | interface |
