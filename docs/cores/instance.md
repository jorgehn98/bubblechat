# Núcleo `instance`: decisiones

## INS-D1. La URL del código fuente solo admite `https` (2026-12-09)
Se muestra en `/source` a cualquier visitante y cumple la obligación de la AGPL, así que debe ser pública: `https`, con host y sin credenciales, hasta 2048 caracteres. Para desarrollo basta el valor por defecto.

## INS-D2. Versión del logo con su propia marca de tiempo
`logo_updated_at` cambia solo con el logo, de modo que `panelBranding().logoVersion` invalida la caché de la imagen sin cambiar cada vez que se edita otro ajuste.

## INS-D3. Hosts internos
`updateSettings` valida y guarda `internalHosts` (nombre de host o IP sin esquema, puerto ni ruta; minúsculas, sin duplicados, 32 como máximo). Los nombres e IPv4 deben llegar ya en forma canónica: se rechaza lo que un parser de URL reescribiría (`2130706433`, `0x7f000001`, `127.1`) o una última etiqueta numérica que no forma una IPv4 válida (`10.0.0.256`), para que nadie cuele un host que no coincida al comparar. IPv6 se guarda comprimida y sin corchetes (`fd00:0::1` → `fd00::1`). `null` equivale a la lista vacía. Se rechazan con el código `forbidden` `0.0.0.0`, `::`, `169.254.0.0/16` (también en su forma IPv6 mapeada, `::ffff:a9fe:a9fe`) y `metadata.google.internal`: son esta misma máquina o los metadatos de la nube, nunca un servicio interno legítimo, y listarlos dejaría abiertos justo los destinos que la política SSRF protege. El canal `internalHosts()` (etapa 2) devuelve la lista sin ámbito, como `sourceUrl`, porque solo lo lee código de servidor. Lo usan los núcleos que hacen llamadas salientes (`leads`, y `tools` en la etapa 3), que pasan la lista a `platform/outbound`, porque la plataforma no importa núcleos. Estar en la lista equivale a declarar ese host de confianza: se salta la comprobación de direcciones y la resolución fijada, y admite `http` en cualquier puerto y ruta. Un dominio público en la lista quedaría expuesto a DNS rebinding hacia la red interna.
