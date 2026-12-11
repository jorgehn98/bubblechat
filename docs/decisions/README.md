# Registro de decisiones

- [00 — Brief](00-brief.md)

| Nº | Decisión | Estado |
|---|---|---|
| [0001](0001-arquitectura-monolito-un-proceso.md) | Monolito en un solo proceso: panel, API del widget, worker y MCP | accepted |
| [0002](0002-lenguaje-y-frameworks.md) | TypeScript en Node 26 LTS, Next.js 16, Preact para el widget | accepted |
| [0003](0003-widget-shadow-dom-preact.md) | Widget en Shadow DOM con validación de dominio en el servidor | accepted |
| [0004](0004-datos-postgres-pgvector.md) | Postgres con pgvector y pg_trgm, ficheros en la base, RPO 24 h y RTO 4 h | accepted |
| [0005](0005-trabajos-pg-boss.md) | Trabajos en segundo plano con pg-boss dentro del proceso | accepted |
| [0006](0006-identidad-better-auth.md) | Better Auth, admin creado por entorno, contraseña temporal | accepted |
| [0007](0007-servicios-externos-y-secretos.md) | Servicios externos mínimos y secretos cifrados | superseded by 0012 |
| [0008](0008-despliegue-y-operacion.md) | Imagen en GHCR, instancia de referencia en Railway EU West | superseded by 0011 |
| [0009](0009-seguridad-privacidad-coste.md) | Seguridad, privacidad y coste: rigor estándar más | superseded by 0014 |
| [0010](0010-gasto-por-cliente.md) | Gasto por cliente: cuota más infraestructura más IA, con margen | superseded by 0013 |
| [0011](0011-topologia-railway-por-cliente.md) | Imagen en GHCR; un proyecto de Railway compartido y uno por cliente | accepted |
| [0012](0012-servicios-externos-openrouter-por-cliente.md) | OpenRouter con una organización y un workspace y una clave por cliente; secretos cifrados | superseded by 0015 |
| [0013](0013-gasto-por-cliente-v2.md) | Gasto por cliente con estimación en directo y cuadre diario con OpenRouter | accepted |
| [0014](0014-seguridad-privacidad-cumplimiento.md) | Seguridad, privacidad y cumplimiento: IA identificada, plantillas legales | accepted |
| [0015](0015-openrouter-cuenta-personal-workspaces.md) | OpenRouter con la cuenta personal y un workspace `bc-<cliente>` por cliente | superseded by 0017 |
| [0016](0016-nombre-repositorio-y-dominios.md) | Repositorio jorgehn98/bubblechat; landing en jorgex.si; instancia en bubblechat.jorgex.si | accepted |
| [0017](0017-openrouter-un-workspace-clave-custom.md) | OpenRouter: un solo workspace con una clave por cliente y una clave de gestión Custom | accepted |
| [0018](0018-railway-tokens-de-proyecto.md) | Railway: un token de proyecto por cliente para el coste de infraestructura | accepted |
| [0019](0019-panel-probar-widget-real.md) | «Probar»: el widget real en el panel, con conversaciones marcadas como prueba | accepted |
| [0020](0020-proveedor-para-todos-los-modelos-embeddings-y-reordenador.md) | Proveedor para todos los modelos, embeddings por bot y reordenador opcional | accepted |
| [0021](0021-catalogo-a-escala-busqueda-lista-y-papeles.md) | Catálogo a escala: búsqueda por palabras, lista compacta y papeles de columna | accepted |

## Pendientes

- Prueba de restauración y confirmación de la región EU West, antes de activar el cliente de referencia (0011).
- Avisos de seguridad y OpenSSF Scorecard de las dependencias al montar el esqueleto (0002).
- Riesgos abiertos aceptados: marcado del texto de IA (art. 50.2), marca blanca y Marco de Privacidad (0014).