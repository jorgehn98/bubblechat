# Núcleo `instance`: decisiones

## INS-D1. La URL del código fuente solo admite `https` (2026-12-09)
Se muestra en `/source` a cualquier visitante y cumple la obligación de la AGPL, así que debe ser pública: `https`, con host y sin credenciales, hasta 2048 caracteres. Para desarrollo basta el valor por defecto.

## INS-D2. Versión del logo con su propia marca de tiempo
`logo_updated_at` cambia solo con el logo, de modo que `panelBranding().logoVersion` invalida la caché de la imagen sin cambiar cada vez que se edita otro ajuste.

## INS-D3. Hosts internos: guardados, sin canal de lectura todavía
`updateSettings` valida y guarda `internalHosts` (nombre de host o IP sin esquema, puerto ni ruta; minúsculas, sin duplicados, 32 como máximo). El canal `internalHosts()` para `platform/outbound` se añadirá con la etapa de herramientas, su primer consumidor.