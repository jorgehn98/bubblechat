---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin), con segunda opinión independiente
revisit-if: pg-boss entra en conflicto con la versión de Node, con el driver o con las migraciones, o la cola necesita más de un proceso
---
# 0005. Trabajos en segundo plano con pg-boss dentro del proceso

## Contexto
Hay tres tipos de trabajo: analítica cuando una conversación queda inactiva (barrido periódico), purga por retención (diaria) e ingesta de documentos (bajo demanda, puede tardar). No hay Redis.

## Opciones
* pg-boss: cola sobre Postgres con planificación cron, reintentos con espera creciente y claves singleton.
* Bucle propio con `FOR UPDATE SKIP LOCKED`.
* Sin cola: ingesta dentro de la petición y cron del sistema.

## Decisión
pg-boss arrancado dentro del proceso (pide Node 22.12 o superior y PostgreSQL 13 o superior; README de pg-boss vía Context7, leído el 2026-12-08). Los trabajos llevan identificadores, nunca datos personales, y son idempotentes. Cada documento tiene su estado (pendiente, procesando, listo o error), y el panel muestra el último latido del worker.

### Consecuencias
* Bien: no hace falta un servicio más, y los reintentos y la planificación vienen resueltos.
* Mal: pg-boss crea su propio esquema en la base de datos.
