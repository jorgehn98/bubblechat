# Núcleo `billing`: registro de decisiones

Nivel 6, prefijo `bil_`. Calcula lo que cuesta cada cliente cada mes ([0013](../decisions/0013-gasto-por-cliente-v2.md)): ajustes de la instancia, cuota y margen por cliente, tipos de cambio del BCE, la fórmula única, la previsión, el cierre de mes y las lecturas que componen todo ello con los costes de `models` e `infra`. La fórmula, la previsión y el cierre son funciones sobre entradas inyectadas; los costes reales se conectan sin cambiar la fórmula (BIL-D13 en adelante).

Canales públicos. Solo admin: `instanceBilling`, `setInstanceBilling`, `clientPricing`, `setClientPricing`, `breakdown`, `clientBreakdown`, `toInstanceCurrency` y `recloseMonth`. Para el usuario de un cliente y el admin: `clientTotal` (BIL-D18). Sin `Scope`, registrados desde `src/instrumentation.ts`: los trabajos `fetchFxJob` (manejador `fetchFxRates`) y `closeMonthJob` (manejador `closePreviousMonth`), y `ensureFxRates`, que el arranque llama para encolar una descarga si faltan tipos. De `clients` importa `clientStatus`, `getClient`, `getClients` y `clientIdsForBilling` (BIL-D11); de `models`, `dailyCostByClient` y `costBreakdown`; de `infra`, `dailyCost`, `syncedThrough` y `connection`.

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

`internal/conversion.ts` (`convert`, la misma función que usa `toInstanceCurrency`): un importe en USD de un día pasa a EUR dividiendo por el tipo publicado ese día o, si el BCE no publicó (fin de semana, festivo), el último anterior. EUR→USD multiplica. La división es a 12 decimales. Sin tipo en ese día o antes → `no_rate`; **nunca** se usa un tipo posterior ni uno inventado. Un importe cero no necesita tipo, y un importe ya en la moneda de destino pasa tal cual. Un tipo debe ser mayor que cero y tener hasta 4 decimales.

`bil_fx_rates` guarda solo los días que publica el BCE; una vez guardado, un tipo no cambia (la descarga inserta con `on conflict do nothing`).

## BIL-D5. Cuota e importe manual enteros desde el día 1; un cambio vale para todo el mes abierto

La cuota fija y el importe manual de infraestructura cuentan **enteros** desde el primer día del mes (decisión del dueño): no se prorratean por días ni por altas a mitad de mes. Un importe manual en otra moneda se convierte con el tipo vigente el **último día del periodo** (`periodEnd`, BIL-D2), aunque ese día no tenga datos. Si el admin cambia la cuota, el margen o la comisión a mitad de mes, el cambio se aplica a todo el mes abierto, que se calcula con los valores vigentes hasta que se cierre; el cierre guarda con qué porcentajes se calculó (`fee_pct`, `margin_pct`).

Esto alcanza también a un mes terminado y sin cierre (los días 1 y 2, o si el cierre falló). Por eso el panel avisa donde se cambia el precio mientras el mes anterior siga sin cerrar: en la pestaña Gasto del cliente (su lista de meses lo marca `provisional`) y en Ajustes · Facturación (algún cliente `provisional` en `breakdown` del mes anterior, una lectura por fuente para todos).

## BIL-D6. Previsión

`internal/forecast.ts` no es otro cálculo: construye los días que faltan del mes y llama a la fórmula. Parte variable hasta hoy (hoy incluido, lo que el llamador pasa) más el gasto medio diario en USD de cada componente, por cada día restante del mes; la cuota y el manual cuentan una vez, enteros. La IA y la infraestructura llegan con **historiales separados** (`aiHistory`, `infraHistory`), porque pueden cubrir días distintos (BIL-D15), y cada media se hace sobre sus propios días, los de gasto cero incluidos. Los días futuros se convierten con el último tipo conocido, y `periodEnd` es el último día del mes. Cada historial se valida: como mucho 14 días válidos, sin repetir y todos anteriores a hoy. El llamador decide qué días hay en cada uno: lo previsto son días de los 14 completos anteriores a hoy (`forecastWindow`, cruzando de mes, por eso el día 1 usa el mes anterior). Un componente sin historial no suma nada por los días que faltan: solo cuenta lo que ya lleva (un cliente creado hoy con Railway prevé la infraestructura y deja la IA en lo de hoy). **Si ninguno de los dos tiene historial**, no hay previsión (`no_history`): el mes hasta hoy no se hace pasar por ella. Quien la muestre la rotula siempre como estimación.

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
- `recloseMonthWith(scope, { clientId, month }, costs, breakdown)` (solo admin; recalcula con la tarificación y los tipos vigentes ahora) añade `revision = max + 1` y conserva las anteriores. Un mes nunca cerrado recibe su revisión 1 de manos del admin. Concurrencia: ambas funciones toman un `pg_advisory_xact_lock` por cliente y mes dentro de su transacción, así cada corrección simultánea obtiene su propia revisión y una corrección no pierde contra la revisión 1 del trabajo (la clave primaria queda como última barrera). Se audita como `billing.month_close` si es la revisión 1 (el primer cierre, hecho por el admin) y como `billing.month_reclose` si ya había una, con el campo `revision` y sin importes.
- `latestClose(clientId, month)` lee la última revisión.

El mes debe empezar el día 1 (restricción de la base y validación). Quien llama decide cuándo cerrar (el trabajo `billing.close-month`, BIL-D17, y `recloseMonth`). Estas funciones son internas (`internal/closes.ts`, BIL-D10).

## BIL-D9. Descarga de los tipos del BCE

`billing.fetch-fx` (`cron: "30 15,21 * * *"` UTC: el BCE publica sobre las 16:00 CET/CEST, que son las 15:00 UTC en invierno y las 14:00 UTC en verano, así que las 15:30 UTC quedan después en ambos casos; la segunda ejecución, a las 21:30, recoge una publicación tardía; hasta tres reintentos con espera creciente (de 5 a 10, de 10 a 20 y de 20 a 40 minutos tras cada fallo), porque la API del BCE suele ir lenta o caerse unos minutos alrededor de la publicación; si fallan todos, la siguiente ejecución completa lo que falte; política `stately` para que el `singletonKey` del arranque valga). Pide `GET ${ECB_API_URL ?? https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A}?startPeriod=…&endPeriod=…&format=csvdata`: desde `min(hoy − 10, último día guardado + 1)`, con un tope de 62 días atrás (así un hueco de más de 10 días se recupera sin pedir un año), hasta hoy; con la tabla vacía, desde **10 días antes** del día 1 del mes anterior: si ese día 1 no es hábil (1 de noviembre de 2026, domingo), BIL-D4 necesita un tipo anterior o el mes entero saldría «sin tipo de cambio» y no se cerraría nunca. Ese primer relleno son como mucho 71 días y el tope de 62 no lo recorta (los últimos días de un mes lo dejaría sin margen). Inserta los días que faltan (`on conflict do nothing`).

- **Formato comprobado con un GET real el 2026-12-09.** Los valores pueden traer menos de 4 decimales (`1.088`). Ese día el CDN respondió 200 incluso sin User-Agent; antes había respondido 503, así que seguimos mandando uno propio.
- **User-Agent propio** (`BubbleChat/<versión>`) y `Accept: text/csv`. El test arranca un BCE falso que responde 503 si el User-Agent no es el nuestro.
- **Límites**: 15 s de plazo (también para el cuerpo), cuerpo leído como flujo con tope de 64 KB (se corta al pasarse; también se rechaza por `content-length`), y no sigue redirecciones (`redirect: "manual"` y un 3xx es el código `redirect`; así se distingue de un fallo de red, cosa que `redirect: "error"` no deja hacer sin leer el mensaje de la excepción).
- **Formato**: columnas buscadas por nombre en la cabecera; `TIME_PERIOD`, `OBS_VALUE`, `CURRENCY` (debe ser USD) y `CURRENCY_DENOM` (EUR) son obligatorias, con el lector de `@/platform/csv` (los campos entre comillas llevan comas). Valor: USD por 1 EUR, mayor que cero y hasta 4 decimales (el BCE manda `1.088`). Una fila con valor vacío se salta; cualquier otra cosa inválida, fecha incluida, deja toda la respuesta como `unexpected_format`, y también una fecha en sábado o domingo (el BCE no publica). Los días fuera del periodo pedido o repetidos se ignoran.
- **Cotas de plausibilidad.** Un tipo fuera de [0,2; 5] es `implausible_rate` (el USD por EUR nunca se ha acercado a esos extremos). Además, `fetchFxRates` rechaza **toda** la respuesta (`implausible_rate`, sin guardar nada) si algún tipo nuevo se mueve más de un 15 % respecto al anterior conocido: el guardado, o el día previo de la misma respuesta. Un movimiento de exactamente el 15 % pasa. Los días ya guardados no se comparan ni se tocan. Los códigos viajan en los datos del evento `billing.fx_failed`, que es el único con etiqueta.
- **El ancla de la comparación no puede ser antigua.** Un tipo nuevo se compara con el anterior conocido solo si este está como mucho 14 días naturales antes (lo mismo vale entre los días de una misma respuesta). Tras una parada más larga el ancla no dice nada del mercado de hoy, y un movimiento real habría rechazado cada descarga para siempre; un tipo guardado de hace 100 días no bloquea, uno de hace 5 sí. **Salida manual** para un tipo guardado que está dentro de las cotas pero es erróneo (los tipos no se actualizan por código): insertar o corregir la fila a mano con SQL en `bil_fx_rates` (`day`, `usd_per_eur`) y dejar que la siguiente ejecución siga desde ahí.
- **Errores como códigos**: `http_<n>`, `timeout`, `network`, `too_large`, `redirect`, `unexpected_format`, `implausible_rate` (más el SQLSTATE de un fallo de la base de datos). Nunca el cuerpo ni el mensaje de la excepción. Mientras al trabajo le queden reintentos, un fallo se lanza para que la cola lo repita y solo deja su código en el log. En el último intento, y en la CLI (`reconcile-now`, que no reintenta), se registra `billing.fx_failed` (aviso, `{ code }`) y se termina sin lanzar: se siguen usando los tipos guardados. Todo lo que toca la base de datos va dentro del mismo `try`: un fallo de la base se registra como su código (el SQLSTATE) y nada más. Un periodo sin datos (el BCE responde 404) se ve como `http_404`; no ocurre en la práctica porque la ventana de 10 días siempre incluye días hábiles.
- **Arranque**: `ensureFxRates()` (tras arrancar la cola) encola una descarga si no hay tipos o el último guardado es anterior al último día laborable (lunes a viernes) previo a hoy. No lanza nunca (un fallo aquí no debe impedir arrancar): solo registra un código.
- **Fuente y términos** para la pantalla de ajustes: debe citar «Fuente: Banco Central Europeo» y decir que los tipos de referencia son solo informativos (el BCE los publica así y no garantiza su uso para transacciones).

## BIL-D10. Qué sigue siendo interno

Sale de `index.ts` solo lo que tiene consumidor. La fórmula, la previsión, `convert`, `buildClose` y el almacenamiento de los cierres (`closeMonth`, `recloseMonthWith`, `latestCloses`) siguen internos: fuera del núcleo se usan a través de `clientTotal`, `breakdown`, `clientBreakdown`, `toInstanceCurrency`, `recloseMonth` y el trabajo `billing.close-month`, que leen los costes ellos mismos. Quien llama nunca pasa importes de coste, precios ni la fecha.

## BIL-D11. `clients.clientIdsForBilling({ month })` no recibe ámbito

El trabajo de cierre no tiene ámbito y no debe fabricar uno. `clientIdsForBilling` (en `clients`, canal con consumidores: solo `billing` puede importarlo) devuelve los ids, ordenados, de los clientes creados antes del final del mes UTC dado (`YYYY-MM-01`) que están activos o se archivaron en el primer instante del mes o después: un cliente archivado a mitad de mes se factura ese mes. Devuelve solo ids. Un mes que no sea el día 1 de un mes real es `InvalidInputError`.

**Limitación.** `clients` no guarda el historial de archivados: un cliente que se archivó y luego se restauró cuenta como activo en los meses pasados (su `archived_at` vuelve a nulo), de modo que un mes antiguo puede incluir a un cliente que entonces estaba archivado. Para el cierre del mes recién terminado no afecta, y la corrección del admin puede revisar el caso.

## BIL-D12. Los ids de cliente son texto sin claves foráneas

`bil_client_pricing.client_id` y `bil_month_closes.client_id` son `text` sin FK, como en MDL-D1: `clients` es otro propietario y un cliente nunca se borra (solo se archiva), así que el cierre de un mes sigue teniendo sentido. La existencia se comprueba al escribir los precios (`clientStatus`).

## BIL-D13. De dónde sale cada coste

- **IA:** `models.dailyCostByClient` para el coste de cada día y `models.costBreakdown` para el reparto, canales sin `Scope` que solo `billing` puede importar (MDL-D21). `aiUsd` es `costUsd` (la cifra real del día más lo que no cubre, o la estimación mientras no está cuadrado) y `aiReconciled` es `reconciled`. Se factura con la cifra de los días; el reparto solo fija las proporciones (BIL-D16).
- **Infraestructura:** `infra.dailyCost`. `none` cuenta 0 en la fórmula pero `amounts.infra` es nulo (un guion, no un cero) y marca `noInfraSource`; `manual` es el importe manual de la fórmula, entero en el mes; `railway` da el `infraUsd` de cada día. `infra.dailyCost` redondea la suma de cada día a 12 decimales, lo máximo que admite `platform/money`.
- `infra` no guarda historial de fuentes ni de vínculos: un mes sin cerrar se calcula con la fuente de hoy.
- Una lectura por fuente para todos los clientes pedidos (por lotes de 500, el máximo de los canales): ajustes, precios, tipos, cierres, `models` e `infra`. Los tipos que se cargan son los del periodo y el último anterior, no toda la tabla.

**Marcas.** `estimatedDays`: días del periodo con coste de IA sin cuadrar, o con llamadas pendientes. `instanceKey`: algún día con `keyMode` `instance` o `mixed`. `defaultFee` y `defaultMargin`: el cliente no tiene valor propio. `freshness.reconciledThrough`: el último día cuadrado entre los leídos. `freshness.railway` (solo admin) es nulo sin conexión. Las marcas son de un mes calculado en vivo; las de un cerrado, en BIL-D14.

**Lo que no se puede calcular** es nulo con su motivo en `missing`, nunca 0:

- `no_rate`: queda solo la cuota (BIL-D2); infraestructura, IA, comisión, margen, total y previsión son nulos.
- `infra_uncovered` (fuente Railway y el periodo empieza antes de `coveredFrom`, INF-D8; sin conexión, o antes de la primera pasada, no hay cobertura): el uso de ese periodo no se conoce y **no es 0**. Infraestructura, margen, total y previsión son nulos; cuota, IA y comisión se calculan. La pantalla lo marca («Railway no tiene el uso de este mes desde su primer día») y no ofrece «Cerrar ahora», ni en el desglose del mes ni en la lista de meses. Con Railway desconectado el uso guardado sigue en la base, pero esos importes no se enseñan.
- `infra_unpriced` (un día de Railway sin precio): infraestructura, margen, total y previsión son nulos; cuota, IA y comisión se calculan. Si el día sin precio cae solo en la ventana de la previsión (BIL-D15), el mes hasta hoy se calcula y solo la previsión es nula, con el mismo motivo.
- `no_history` (solo la previsión): ni la IA ni la infraestructura tienen un día que promediar (BIL-D6, BIL-D15), típicamente un cliente creado hoy sin Railway. El mes hasta hoy se calcula entero; la previsión es nula. Un motivo del mes hasta hoy (`no_rate`, `infra_*`) va antes. La pestaña Gasto lo explica junto al guion de la previsión, la lista de clientes lo marca («Sin histórico para la previsión») y el usuario del cliente lo ve tal cual (BIL-D18). En la previsión total de `breakdown` ese cliente cuenta con su total hasta hoy, con el mismo criterio que la infraestructura sin fuente cuenta 0: un cliente nuevo no deja sin previsión a toda la instancia. Si la previsión de algún cliente falta por otro motivo, la previsión total es nula.

## BIL-D14. Mes abierto, provisional y cerrado

Se leen el mes UTC en curso y los 12 anteriores; fuera de eso es `month: out_of_window`, y algo que no es un mes, `invalid`.

- **`open`:** el mes en curso, con `periodEnd = hoy` y previsión.
- **`provisional`:** un mes terminado sin cierre, calculado en vivo con `periodEnd` en su último día.
- **`closed`:** la última revisión, con su moneda, su comisión y su margen.

**Un mes cerrado se muestra desde su foto**, que no guarda las marcas: `estimatedDays` es 0, `instanceKey`, `defaultFee` y `defaultMargin` son falsos y `missing` es nulo. La única excepción es una aproximación sobre la infraestructura: si la foto congeló 0 y el cliente no tiene fuente **ahora**, `amounts.infra` es nulo y `noInfraSource` verdadero, porque ese 0 casi siempre era «no se sabe». Puede equivocarse en los dos sentidos (un cierre sin fuente de un cliente que la tiene ahora muestra 0, y un 0 real de una fuente ya quitada muestra un guion). *Propuesta, sin hacer:* guardar las marcas en `bil_month_closes`, que necesita una migración.

`variable` es total − cuota. **Totales de `breakdown`:** suma de los componentes ya redondeados de los clientes facturados en la moneda de la instancia; un cierre en otra moneda queda fuera y se cuenta en `excluded`. Un cliente sin fuente suma 0 de infraestructura; si a algún cliente incluido le falta un componente por `missing`, ese total es nulo. `cost` es infraestructura + IA.

**Facturado** (`billable`): el cliente está en `clientIdsForBilling` del mes, o el mes tiene un cierre. Sin `clientIds`, `breakdown` toma esa lista. Con ellos calcula los que se le piden, existieran o no ese mes: los no facturados llevan `billable: false`, quedan fuera de los totales y se cuentan en `notBilled` (sus importes son lo que costarían, no se le cobran a nadie). La pestaña Gasto de un mes así enseña los costes (infraestructura, IA y comisión) y deja con un guion la cuota, el margen y el total, para que no parezcan cobrados.

**Meses listados** (`previous` del cliente y `months` del admin): hacia atrás hasta 12, los cerrados y, mientras no lo esté, el mes anterior si el cliente se factura en él, tenga o no coste o cuota (la misma regla que el cierre). Un mes más antiguo sin cerrar no aparece en la lista.

## BIL-D15. Entradas de la previsión

Del mes abierto se lee una vez desde el menor entre el día 1 y hoy − 14. La ventana son los 14 días completos anteriores a hoy (`forecastWindow`, cruzando de mes), **los días sin gasto incluidos**, y cada componente toma la suya (issue #18):

- **IA:** los días de la ventana desde que se creó el cliente (día UTC de `createdAt`, de `clients.getClient` o `getClients`). Un cliente creado hoy no tiene historial de IA. Un cliente **archivado** ya no gasta IA (sus bots no responden y su clave se apaga), así que esos días cuentan 0: la previsión se queda en la IA que lleva hasta hoy. No se vacía el historial, porque sin Railway daría `no_history` y un guion. Su infraestructura se sigue previendo, porque puede seguir costando. Al restaurarlo vuelve el cálculo normal.
- **Infraestructura de Railway:** esos mismos días más los anteriores a la creación que Railway cubre (`coveredFrom` no nulo y día ≥ `coveredFrom`): el uso del proyecto vinculado se conoce desde antes de que existiera el cliente. Un día anterior a la creación y a `coveredFrom` simplemente no entra; no cuenta como no cubierto. Un día posterior a la creación y anterior a `coveredFrom` sí deja la previsión nula con `infra_uncovered`, como antes, y un día sin precio dentro de la ventana de la infraestructura la deja nula con `infra_unpriced`.
- **Manual o sin fuente:** sin historial de infraestructura; el manual cuenta entero una vez.

Si las dos ventanas quedan vacías, la previsión es nula con `no_history` (BIL-D13).

## BIL-D16. Reparto por bot, modelo y finalidad

El reparto es de la IA a coste: cada parte es `amounts.ai` × su USD ÷ la suma en USD, a 2 decimales. El céntimo que sobra o falta va a la parte mayor, así las partes suman exactamente `amounts.ai`; si restarlo la dejara por debajo de 0 (muchas partes diminutas redondeadas hacia arriba), lo que no puede dar sale de la siguiente. Un coste sin nada a lo que repartirlo es una parte `null` («sin atribuir»); sin `amounts.ai`, cada parte es nula. El reparto se hace con la proporción global del mes, no día a día: con tipos que cambian dentro del mes es una aproximación.

Un cierre guarda su reparto en `breakdown`, construido dentro de la transacción a partir de la `ai` de la propia foto, con claves anulables (es `jsonb`: no hace falta migración). Un mes cerrado muestra ese reparto, sin volver a leer `models`.

## BIL-D17. Trabajo `billing.close-month` y `recloseMonth`

`cron: "0 6 * * *"` UTC, **todos los días** y no solo el 3 como decía el diseño: lo que no se pudo cerrar se reintenta al día siguiente. Los días 1 y 2 no hace nada (el cuadre todavía no ha visto dos veces el último día). Desde el 3 cierra el mes anterior de **todos** los clientes de `clientIdsForBilling` que no lo tengan cerrado, también los que no tienen nada que cobrar: un cierre a 0,00 fija la decisión, y sin él una cuota puesta después se cobraría hacia atrás.

No se congela un mes incompleto. El trabajo salta al cliente y `recloseMonth` lanza `ConflictError` con el mismo código:

- `infra_stale`: el cliente tiene Railway y `infra.syncedThrough` es nulo o no es posterior al último día del mes. La sincronización vuelve a pedir el día anterior (INF-D6), así que solo entonces el último día se ha leído después de acabar. La marca se lee **antes** que los costes. Con Railway desconectado no hay marca: esos clientes no se cierran hasta reconectar, o hasta quitarles los vínculos.
- `infra_uncovered`: el mes empieza antes del primer día desde el que se conoce el uso del cliente (BIL-D13). Congelarlo guardaría una infraestructura de 0 que el cliente vería. Ese mes no se puede cerrar con Railway: el admin, si sabe el coste, cambia la fuente a un importe manual, lo cierra y vuelve a vincular. Un cliente manual o sin fuente no cambia.
- `infra_unpriced`: un día sin precio quedaría congelado como si costara 0. `infra.setPrice` no admite fechas anteriores al mes en curso, así que en un mes pasado solo se arregla en la base de datos (hoy no puede ocurrir: las cinco medidas tienen precio desde 1970).

**Eventos** (avisos, sin importes ni mensajes): un `billing.close_failed` por cliente que falla, con su `clientId` y `{ code }` (`no_rate`, `infra_stale`, `infra_uncovered`, `infra_unpriced` o un código seguro); y un `billing.close_run_failed` con `{ code }` cuando falla la lista de clientes o la lectura de un lote, no uno por cliente. Un cliente que falla no detiene a los demás. Sin reintentos dentro del día.

**`recloseMonth`** además rechaza con `ConflictError("not_billed")` el primer cierre de un mes de un cliente que no se factura en él (corregir un cierre que existe sí se puede). Lee los costes y el reparto **con el candado del mes ya tomado**, así la revisión posterior nunca tiene costes más viejos. Como esa lectura usa el pool mientras la transacción retiene una de sus conexiones, las correcciones de un proceso van **de una en una**: sin esa cola, con tantas esperando el candado como conexiones tiene el pool, la que lo tiene no podría leer y ninguna terminaría. Un error que no es del dominio sale solo con su código (`BillingStoreError`): el de la base de datos lleva los parámetros, importes incluidos.

## BIL-D18. Ámbito

`clientTotal` es la única lectura de dinero de un usuario de cliente: solo su cliente (`clients.getClient` con su ámbito; otro id, uno desconocido o uno mal formado son el mismo `NotFoundError`) y solo el total hasta hoy, la previsión y los totales de meses anteriores, construido campo a campo. Nunca cuota, infraestructura, IA, comisión ni margen, y su motivo cuando falta una cifra es `no_rate`, `no_history` (solo la previsión: aún no hay días que promediar) o `unavailable`, sin decir qué parte del coste falta. El ámbito se comprueba antes de llamar a los canales sin `Scope` de `models` e `infra`. El resto es solo de admin (guardián 5). `toInstanceCurrency` devuelve el importe sin redondear: lo formatea la pantalla. Un día o un mes del año 0000 es `invalid` (Postgres no lo tiene).

## Limitaciones conocidas

- El trabajo de cierre solo mira el mes anterior: si la instancia no corre ningún día entre el 3 y el fin de mes, ese mes no se cierra solo y deja de listarse al pasar al siguiente. Un mes atascado lo cierra el admin en la pestaña Gasto del cliente con «Cerrar ahora» (`recloseMonth`): en su fila provisional mientras sea el mes anterior y, también después, eligiéndolo en el selector de mes, en el desglose (hasta 12 meses atrás).
- La cobertura de Railway (INF-D8) es de la conexión: tras reconectar o tras un hueco de más de 62 días, «Recalcular» un mes anterior ya cerrado se rechaza con `infra_uncovered` (la foto se conserva), aunque su uso siga guardado.
- Añadir hoy un vínculo atribuye al cliente también el uso pasado ya leído de ese proyecto.
- Un cliente archivado antes de un mes y restaurado después del día 3 pasa a contar como facturado en él (BIL-D11), y la pasada siguiente lo cierra con la cuota de ese momento.
- `fx_last_day` es el día del último *tipo* usado, no el último día con datos.
- El disparador de solo inserciones de `bil_month_closes` bloquea también cualquier relleno o borrado futuro con `UPDATE`/`DELETE` (una migración de relleno, o el borrado de los datos de un cliente): un cambio así necesita una migración que trate el disparador de forma explícita (desactivarlo, cambiar y volver a crearlo).
- El parámetro `now` de `closeMonth` y `recloseMonthWith` existe solo para los tests: los llamadores de producción no deben pasarlo.
- Una instancia sin ningún tipo guardado (primer arranque sin red) no puede cerrar meses con gasto en USD si su moneda es EUR: el cierre devuelve `no_rate` hasta que la descarga tenga éxito.
