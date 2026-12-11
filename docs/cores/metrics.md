# Dueño `metrics`: registro de decisiones

Transversal (`crosscut`, `src/crosscut/metrics`), sin tablas. Importa las superficies de `conversations` (`countConversations`, `countMessages`), `leads` (`countLeads`), `models` (`tokenUsage`) y `analytics` (`botInsights`, `clientInsights`), y `@/platform/domain`. Lo usan las pantallas del panel y el MCP del admin. Canales: `clientMetrics` y `botMetrics`.

## MET-D1. Solo compone

No hace ninguna consulta propia, no suma dinero y pasa **siempre** el `Scope` de quien llama a cada lectura, que es la que filtra. No comprueba quién es dueño de un id ni fabrica un `Scope`. Los nombres de bots y apariencias los pone el panel.

## MET-D2. Qué cuenta cada cifra, y de qué mes

`Figures = { conversations, messages, contacts, inputTokens, outputTokens }`. El mes es un mes UTC, `"YYYY-MM-01"` (otra cosa es `InvalidInputError`), y la ventana `[día 1 a las 00:00Z, día 1 del siguiente a las 00:00Z)`.

| Cifra | Cuenta | Por qué fecha |
|---|---|---|
| `conversations` | Las que tienen al menos un mensaje del visitante | Creación (CNV-D17) |
| `messages` | Del visitante y del asistente | La de cada mensaje |
| `contacts` | Leads | Creación del lead |
| `inputTokens`, `outputTokens` | **Todas** las finalidades (chat, embeddings y analítica). El reparto por finalidad es del admin y no sale de aquí | La de la llamada |
| `insights` | Conversaciones analizadas | **El momento del análisis** (`analyzed_at`, ANA-D2) |

- **Las fechas no son la misma.** Una conversación creada el último día del mes puede tener mensajes y análisis del mes siguiente, así que `insights.analyzed` no tiene por qué coincidir con `conversations`, ni `resolved + unresolved + unclear` sumar las conversaciones del mes. El panel no debe calcular un porcentaje de una cifra sobre la otra.
- **Lo borrado deja de contar.** La retención o un borrado quitan conversaciones, mensajes, leads y análisis de meses pasados; los tokens se conservan (`models.forgetConversations` solo suelta el puntero). No hay foto mensual de las métricas.
- `clientId` en las lecturas de recuento (CNV-D17, LED-D21, MDL-D22) es lo que permite agrupar por bot y por apariencia las filas de un solo cliente.

- **Las pruebas del panel** ([0019](../decisions/0019-panel-probar-widget-real.md)) no cuentan en `conversations`, `messages`, `contacts` ni `insights`: las lecturas que se componen las dejan fuera (CNV-D18, LED-D22, ANA-D12). Sus tokens **sí** cuentan en `inputTokens` y `outputTokens`, porque son consumo real de la clave del cliente, igual que su coste cuenta en el gasto.

## MET-D3. Ámbito: lo ajeno se responde como lo que no existe

Un usuario de cliente que pide otro cliente, o un bot de otro cliente, recibe todo a cero, `byBot` y `byAppearance` vacíos y el resumen vacío, exactamente igual que con un id inexistente o mal formado: no hay error que distinga. Sale de las lecturas compuestas, que filtran por el ámbito; `metrics` no añade ninguna comprobación.

## MET-D4. Grupos, la clave vacía y los totales

- `clientMetrics(scope, { clientId, month })` → `{ month, totals, byBot, byAppearance, insights }`; `botMetrics(scope, { botId, month })` → `{ month, totals, byAppearance, insights }`. Un grupo con las cinco cifras a cero no aparece (leerlo como ceros), tampoco el de una llamada que no usó tokens, como un embedding fallido.
- `clientId` y `botId` en forma de uuid se pasan a minúsculas antes de leer: las columnas `uuid` no distinguen mayúsculas y las de texto sí, y sin normalizar las cifras de un mismo id discreparían.
- Las llamadas sin apariencia (los embeddings y las filas anteriores a `mdl_calls.appearance_id`) van en `byAppearance[""]`, solo con tokens; los análisis llevan la apariencia de su conversación. Esos tokens cuentan en `totals` y en `byBot`, y la tabla por apariencia debe mostrar esa fila («sin apariencia») o decir que el total la incluye. La fila la ven el admin y el cliente: puede revelar a un cliente qué parte de sus tokens son de embeddings, y se acepta porque son tokens de su propio consumo, nunca dinero.
- `totals` es la suma de `byAppearance`, no otra lectura: cada fila de las cuatro fuentes está en un solo grupo (la clave vacía incluida), así el total no puede discrepar de la tabla y la página hace cuatro consultas menos. `byBot` se lee aparte: en el mes en curso, las escrituras que caigan entre las lecturas pueden hacer que `byBot` y `byAppearance` difieran (en cualquier cifra, tokens incluidos) hasta la siguiente carga.
- Una página hace como mucho 10 consultas, nunca una por fila. Con 100.000 conversaciones, `clientMetrics` del cliente que tiene la mitad tarda unos 120 ms de mediana y `botMetrics` unos 80 ms (CNV-D17).

## Qué prueba qué

`metrics.int.test.ts` (Postgres, dos clientes): totales, por bot y por apariencia con los bordes del mes (creada a las 23:59:59Z del último día frente a las 00:00:00Z del siguiente; mensaje del mes siguiente de una conversación de este y al revés), la clave vacía, las analíticas por fecha de análisis, un id propio y uno ajeno en la misma ronda, ajeno igual que inexistente y mal formado, un id propio en mayúsculas, un grupo sin cifras, el cambio de año y el mes inválido. El guardián 5 no recorre dueños `crosscut`: las lecturas que se componen están registradas en el de sus núcleos.
