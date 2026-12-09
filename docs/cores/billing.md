# Núcleo `billing`: registro de decisiones

Nivel 6, prefijo `bil_`. Calcula lo que cuesta cada cliente cada mes ([0013](../decisions/0013-gasto-por-cliente-v2.md)): ajustes de la instancia, cuota y margen por cliente, tipos de cambio del BCE, la fórmula única, la previsión y el cierre de mes. Esta primera parte (T52) son **funciones puras sobre entradas inyectadas** más su almacenamiento idempotente: todavía no lee `models` ni `infra` (la tarea T56 conecta `models.dailyCostByClient` e `infra.dailyCost` a esas entradas sin cambiar la fórmula) y no tiene pantallas.

Canales públicos (todos solo admin): `instanceBilling`, `setInstanceBilling`, `clientPricing`, `setClientPricing`, el trabajo `fetchFxJob` con su manejador `fetchFxRates` (registrado desde `src/instrumentation.ts`) y `ensureFxRates`, que el arranque llama para encolar una descarga si faltan tipos. Importa un canal de `clients` (`clientStatus`) y otro solo para `billing`, `clientIdsForBilling` (BIL-D11).

## BIL-D1. Los importes son texto decimal; solo se redondea al presentar y al cerrar

Cada importe viaja como texto (`"12.30"`), se calcula con `@/platform/money` (BigInt escalado a 12 decimales, sin coma flotante) y vive en `numeric` en SQL, que Drizzle devuelve como texto y así se queda. El guardián `tests/unit/money-literals.test.ts` vigila `src/cores/billing`: ni `Number(`, `parseFloat`, `toFixed`, `Math.round`… ni `mode: "number"`, comentarios incluidos. Las entradas de las órdenes son texto con como mucho 2 decimales *escritos* (`"7.250"` no vale aunque valga lo mismo); un número JavaScript es `invalid`. Una cifra se redondea a 2 decimales (mitad lejos de cero) en dos sitios y nada más: al cerrar el mes y al mostrarla (`formatMoney`).

## BIL-D2. Una sola fórmula, con los componentes redondeados y el total como su suma

`internal/formula.ts` es el único lugar del proyecto que calcula un importe del mes:

- IA = Σ conversión de `aiUsd` de cada día; infraestructura = Σ conversión de `infraUsd` de cada día + el importe manual.
- comisión = IA × comisión de OpenRouter % / 100; margen = (infraestructura + IA + comisión) × margen % / 100 (sin redondear, a 12 decimales).
- Se redondea **cada** componente (cuota, infraestructura, IA, comisión, margen) a 2 decimales y **total = suma de los componentes ya redondeados**. Así el total del cliente y el desglose del admin no pueden diferir en un céntimo. Ejemplo del test: IA 0,005 e infraestructura 0,005 dan 0,01 + 0,01 = 0,02, mientras que redondear la suma exacta (0,010) daría 0,01.
- El margen negativo es un descuento sobre infraestructura, IA y comisión, no sobre la cuota. Redondear cada componente por separado puede dejar el margen redondeado por encima de las partes que descuenta (0,004 de IA y 0,004 de infraestructura con −100 %: margen −0,01 frente a 0,00 + 0,00, total = cuota − 0,01). Regla, ya con los componentes redondeados: **infraestructura + IA + comisión + margen nunca baja de 0** (si lo hiciera, el margen se recorta a −(infraestructura + IA + comisión)), y con un margen de **exactamente −100 %** el margen es ese valor negado, de modo que esa parte vale exactamente 0 y el total es la cuota, sea cual sea el redondeo de cada componente (0,005 y 0,005 con −100 %: partes 0,01 + 0,01, margen −0,02, total = cuota). El total nunca baja de la cuota.
- **`periodEnd` y rangos.** La fórmula recibe el último día del periodo (`periodEnd`: el último día del mes para un mes cerrado o una previsión, hoy para el mes abierto hasta hoy). Los días deben estar en ese mes y no después de `periodEnd` (si no, error), y el importe manual en otra moneda se convierte con el tipo vigente en `periodEnd`, no con el último día que tenga datos. `computeMonth` acepta los mismos rangos que las órdenes de ajustes (cuota 0–1 000 000, comisión 0–100 %, margen −100–1000 %, hasta 2 decimales) y costes no negativos.
- La salida añade `reconciledDays` (días con IA cuadrada con OpenRouter) y `fxLastDay`, el último día del BCE cuyo tipo entró en algún importe (nulo si no hizo falta convertir). Si una conversión necesaria no tiene tipo, el resultado es `no_rate` y lleva solo la cuota: quien llama muestra «sin tipo de cambio».

Cada columna de `bil_month_closes` guarda su componente redondeado y una restricción de la base comprueba que `total` es su suma.

## BIL-D3. Moneda de la instancia y qué pasa al cambiarla

El admin elige EUR o USD. Cambiarla **no convierte nada**: la cuota y el margen por defecto conservan su número, y los meses ya cerrados guardan su moneda (`bil_month_closes.currency`) y su cifra. El mes abierto se calcula entero en la moneda nueva. La conversión de un importe manual a otra moneda se explica en BIL-D5.

## BIL-D4. Conversión diaria sin inventar tipos

`internal/conversion.ts` (`convert`, la misma función que usará `toInstanceCurrency`): un importe en USD de un día pasa a EUR dividiendo por el tipo publicado ese día o, si el BCE no publicó (fin de semana, festivo), el último anterior. EUR→USD multiplica. La división es a 12 decimales. Sin tipo en ese día o antes → `no_rate`; **nunca** se usa un tipo posterior ni uno inventado. Un importe cero no necesita tipo, y un importe ya en la moneda de destino pasa tal cual. Un tipo debe ser mayor que cero y tener hasta 4 decimales.

`bil_fx_rates` guarda solo los días que publica el BCE; una vez guardado, un tipo no cambia (la descarga inserta con `on conflict do nothing`).

## BIL-D5. Cuota e importe manual enteros desde el día 1; un cambio vale para todo el mes abierto

La cuota fija y el importe manual de infraestructura cuentan **enteros** desde el primer día del mes (decisión del dueño): no se prorratean por días ni por altas a mitad de mes. Un importe manual en otra moneda se convierte con el tipo vigente el **último día del periodo** (`periodEnd`, BIL-D2), aunque ese día no tenga datos. Si el admin cambia la cuota, el margen o la comisión a mitad de mes, el cambio se aplica a todo el mes abierto, que se calcula con los valores vigentes hasta que se cierre; el cierre guarda con qué porcentajes se calculó (`fee_pct`, `margin_pct`).

## BIL-D6. Previsión

`internal/forecast.ts` no es otro cálculo: construye los días que faltan del mes y llama a la fórmula. Parte variable hasta hoy (hoy incluido, lo que el llamador pasa) más el gasto medio diario en USD (IA e infraestructura por separado) de los días de historial dados, por cada día restante del mes; la cuota y el manual cuentan una vez, enteros. Los días futuros se convierten con el último tipo conocido, y `periodEnd` es el último día del mes. El historial se valida: como mucho 14 días válidos, sin repetir y todos anteriores a hoy. El llamador decide qué días hay en el historial: lo previsto son los 14 días completos anteriores a hoy (`forecastWindow`, cruzando de mes, por eso el día 1 usa el mes anterior), con los días sin gasto incluidos; si pasa menos, se promedia sobre esos; sin historial, solo cuenta lo que ya hay. Quien la muestre la rotula siempre como estimación.

## BIL-D7. Ajustes y precios: validación en el servidor, auditoría solo con nombres

`setInstanceBilling` es un parche (cualquier campo ausente no cambia; no hay `null` porque los ajustes siempre tienen valor). Comisión de OpenRouter 0–100, margen −100–1000 y cuota 0–1 000 000, todos con como mucho 2 decimales; moneda `EUR|USD`; impuestos `excluded|included`. Un error es `InvalidInputError` en el campo, con `invalid` (no es un decimal de hasta 2 decimales, o no es texto) o `out_of_range`. `setClientPricing` recibe `monthlyFee` y `marginPct` (texto o `null`: `null` sigue al valor por defecto de la instancia; si los dos son `null` se borra la fila). El cliente debe existir (`clientStatus` de `clients`): un id desconocido o mal formado es `NotFoundError`, como en los demás núcleos. Sin fila de ajustes las lecturas devuelven los valores por defecto (EUR, 5,50 %, cuota 0, margen 0, impuestos excluidos), como `instance`. La auditoría (`billing.settings_update`, `billing.pricing_update`) lista solo los nombres de campo que cambiaron, nunca importes; un valor igual al guardado no registra nada, y un parche que no cambia nada no crea ni la fila de ajustes (`updatedAt` sigue nulo en una base nueva).

## BIL-D8. Cierre de mes: instantánea con revisiones y entradas congeladas

`bil_month_closes` solo se inserta: no hay `update` ni `delete`. La clave `(client_id, month, revision)` admite correcciones como filas nuevas. `buildClose` es pura: aplica la fórmula a las entradas de todo el mes y devuelve la instantánea (componentes redondeados, porcentajes aplicados, días cuadrados, días del mes, `fxLastDay`). Las entradas congeladas son esas: lo que se guarda no se recalcula nunca, aunque cambien después los tipos, la cuota o el modelo de precios; lo que explica el importe está en las columnas y en `breakdown` (`jsonb` validado: `byBot`, `byModel`, `byPurpose`, importes en texto decimal).

**Los tipos de cada día no se copian a la instantánea.** Basta con `fx_last_day` porque `bil_fx_rates` solo se inserta por código (nunca se actualiza un tipo ya guardado, BIL-D4). Una corrección hecha después de que se rellene un día que faltaba (la descarga recupera huecos, BIL-D9) puede dar otra cifra que el cierre original: es justo para lo que sirve la corrección, y la revisión anterior se conserva.

- **Qué recibe y qué lee el núcleo.** Quien llama pasa solo lo que midió: `clientId`, `month`, los costes (`days` y `manual`, validados con un esquema estricto: nada más cabe) y el `breakdown`. La moneda, la cuota, el margen (la tarificación efectiva del cliente), la comisión de OpenRouter y los tipos de cambio los lee el propio núcleo, **dentro de la misma transacción** que escribe el cierre, de `bil_settings`, `bil_client_pricing` y `bil_fx_rates`: nada que fije el precio puede venir de una petición. `periodEnd` es el último día del mes.
- **Solo un mes terminado.** Se cierra o se corrige únicamente un mes anterior al mes UTC en curso (`month < primer día del mes actual`); si no, `InvalidInputError` con `month: not_ended` y no se escribe nada.
- **Importes que no caben.** Antes de insertar se comprueba que cada importe de la instantánea cabe en su columna (`numeric(14,2)`); si no, `InvalidInputError` con `costs: out_of_range` (o `invalid` si el importe ni siquiera cabe en el módulo de dinero), nunca un error de la base de datos con los parámetros.
- **Solo inserciones, también en la base.** Un disparador `BEFORE UPDATE OR DELETE` (`bil_month_closes_append_only`, con su función del mismo nombre) lanza `restrict_violation`: un `UPDATE` o un `DELETE` falla aunque lo ejecute otro código. `TRUNCATE` no lo activa (los tests lo usan para limpiar).
- `closeMonth({ clientId, month, costs, breakdown, by: "job" })` inserta la revisión 1 y es idempotente: si el mes ya tiene cierre no escribe nada (`exists`); dos llamadas a la vez dejan una fila. Si falta un tipo, devuelve `no_rate` y no escribe: el siguiente intento, con el tipo ya descargado, cierra.
- `recloseMonthWith(scope, { clientId, month }, costs, breakdown)` (solo admin; recalcula con la tarificación y los tipos vigentes ahora) añade `revision = max + 1` y conserva las anteriores. Un mes nunca cerrado recibe su revisión 1 de manos del admin. Concurrencia: ambas funciones toman un `pg_advisory_xact_lock` por cliente y mes dentro de su transacción, así cada corrección simultánea obtiene su propia revisión y una corrección no pierde contra la revisión 1 del trabajo (la clave primaria queda como última barrera). Se audita (`billing.month_reclose`, campo `revision`, sin importes).
- `latestClose(clientId, month)` lee la última revisión.

El mes debe empezar el día 1 (restricción de la base y validación). Quien llama decide cuándo cerrar (el trabajo `billing.close-month` de T56). **Estas funciones son internas** (`internal/closes.ts`, no salen de `index.ts`) hasta que T56 añada sus consumidores y los canales `recloseMonth`, `clientTotal`, `breakdown`, `clientBreakdown` y `toInstanceCurrency`; hasta entonces las usa solo el test. Lo mismo vale para la fórmula, la previsión y las conversiones.

## BIL-D9. Descarga de los tipos del BCE

`billing.fetch-fx` (`cron: "30 15,21 * * *"` UTC: el BCE publica sobre las 16:00 CET/CEST, que son las 15:00 UTC en invierno y las 14:00 UTC en verano, así que las 15:30 UTC quedan después en ambos casos; la segunda ejecución, a las 21:30, recoge una publicación tardía; sin reintentos, la siguiente ejecución completa lo que falte; política `stately` para que el `singletonKey` del arranque valga). Pide `GET ${ECB_API_URL ?? https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A}?startPeriod=…&endPeriod=…&format=csvdata`: desde `min(hoy − 10, último día guardado + 1)`, con un tope de 62 días atrás (así un hueco de más de 10 días se recupera sin pedir un año), hasta hoy; con la tabla vacía, desde el día 1 del mes anterior. Inserta los días que faltan (`on conflict do nothing`).

- **Formato comprobado con un GET real el 2026-12-09.** Los valores pueden traer menos de 4 decimales (`1.088`). Ese día el CDN respondió 200 incluso sin User-Agent; antes había respondido 503, así que seguimos mandando uno propio.
- **User-Agent propio** (`BubbleChat/<versión>`) y `Accept: text/csv`. El test arranca un BCE falso que responde 503 si el User-Agent no es el nuestro.
- **Límites**: 15 s de plazo (también para el cuerpo), cuerpo leído como flujo con tope de 64 KB (se corta al pasarse; también se rechaza por `content-length`), y no sigue redirecciones (`redirect: "manual"` y un 3xx es el código `redirect`; así se distingue de un fallo de red, cosa que `redirect: "error"` no deja hacer sin leer el mensaje de la excepción).
- **Formato**: columnas buscadas por nombre en la cabecera; `TIME_PERIOD`, `OBS_VALUE`, `CURRENCY` (debe ser USD) y `CURRENCY_DENOM` (EUR) son obligatorias, con el lector de `@/platform/csv` (los campos entre comillas llevan comas). Valor: USD por 1 EUR, mayor que cero y hasta 4 decimales (el BCE manda `1.088`). Una fila con valor vacío se salta; cualquier otra cosa inválida, fecha incluida, deja toda la respuesta como `unexpected_format`, y también una fecha en sábado o domingo (el BCE no publica).
- **Cotas de plausibilidad.** Un tipo fuera de [0,2; 5] es `implausible_rate` (el USD por EUR nunca se ha acercado a esos extremos). Además, `fetchFxRates` rechaza **toda** la respuesta (`implausible_rate`, sin guardar nada) si algún tipo nuevo se mueve más de un 15 % respecto al anterior conocido: el guardado, o el día previo de la misma respuesta. Un movimiento de exactamente el 15 % pasa. Los días ya guardados no se comparan ni se tocan. Los códigos viajan en los datos del evento `billing.fx_failed`, que es el único con etiqueta. Los días fuera del periodo pedido o repetidos se ignoran.
- **Errores como códigos**: `http_<n>`, `timeout`, `network`, `too_large`, `redirect`, `unexpected_format`. Nunca el cuerpo ni el mensaje de la excepción. Ante un fallo se registra `billing.fx_failed` (aviso, `{ code }`) y el trabajo termina sin lanzar: se siguen usando los tipos guardados. Todo lo que toca la base de datos va dentro del mismo `try`: un fallo de la base se registra como su código (el SQLSTATE) y nada más. Un periodo sin datos (el BCE responde 404) se ve como `http_404`; no ocurre en la práctica porque la ventana de 10 días siempre incluye días hábiles.
- **Arranque**: `ensureFxRates()` (tras arrancar la cola) encola una descarga si no hay tipos o el último guardado es anterior al último día laborable (lunes a viernes) previo a hoy. No lanza nunca (un fallo aquí no debe impedir arrancar): solo registra un código.
- **Fuente y términos** para la pantalla de ajustes de T56: debe citar «Fuente: Banco Central Europeo» y decir que los tipos de referencia son solo informativos (el BCE los publica así y no garantiza su uso para transacciones).

## BIL-D10. Qué es interno hasta T56

Sale de `index.ts` solo lo que ya tiene consumidor: las lecturas y órdenes de ajustes y precios, el trabajo de tipos de cambio y `ensureFxRates`. Quedan internos, sin consumidores todavía, la fórmula, la previsión, `convert`, el cierre y su almacenamiento. T56 añadirá `clientTotal`, `breakdown`, `clientBreakdown`, `toInstanceCurrency`, el `recloseMonth` público y el trabajo `billing.close-month`, alimentando la fórmula con `models.dailyCostByClient` e `infra.dailyCost` sin tocarla.

## BIL-D11. `clients.clientIdsForBilling({ month })` no recibe ámbito

El trabajo de cierre no tiene ámbito y no debe fabricar uno. `clientIdsForBilling` (en `clients`, canal con consumidores: solo `billing` puede importarlo) devuelve los ids, ordenados, de los clientes creados antes del final del mes UTC dado (`YYYY-MM-01`) que están activos o se archivaron en el primer instante del mes o después: un cliente archivado a mitad de mes se factura ese mes. Devuelve solo ids. Un mes que no sea el día 1 de un mes real es `InvalidInputError`.

**Limitación.** `clients` no guarda el historial de archivados: un cliente que se archivó y luego se restauró cuenta como activo en los meses pasados (su `archived_at` vuelve a nulo), de modo que un mes antiguo puede incluir a un cliente que entonces estaba archivado. Para el cierre del mes recién terminado no afecta, y la corrección del admin puede revisar el caso.

## BIL-D12. Los ids de cliente son texto sin claves foráneas

`bil_client_pricing.client_id` y `bil_month_closes.client_id` son `text` sin FK, como en MDL-D1: `clients` es otro propietario y un cliente nunca se borra (solo se archiva), así que el cierre de un mes sigue teniendo sentido. La existencia se comprueba al escribir los precios (`clientStatus`).

## Limitaciones conocidas

- La fórmula, la previsión y el cierre no leen costes reales hasta T56; sus pruebas usan entradas fabricadas.
- `fx_last_day` es el día del último *tipo* usado, no el último día con datos.
- Una instancia sin ningún tipo guardado (primer arranque sin red) no puede cerrar meses con gasto en USD si su moneda es EUR: el cierre devuelve `no_rate` hasta que la descarga tenga éxito.
