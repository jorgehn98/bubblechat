---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin), con segunda opinión independiente
revisit-if: las actualizaciones de Better Auth rompen cada pocos meses, o la instancia necesita varias réplicas (su límite de intentos es en memoria)
---
# 0006. Identidad con Better Auth: admin creado por entorno, usuarios con contraseña temporal

## Contexto
Hay un admin por instancia y usuarios de cliente con email y contraseña, sin SMTP. El admin da de alta a los usuarios y les cambia la contraseña. Los visitantes del widget son anónimos.

## Opciones
* Better Auth con el adaptador de Drizzle y el plugin de admin.
* Sesiones propias con argon2id (unas 300 líneas).
* Auth.js con credenciales (JWT por defecto, encaja peor).

## Decisión
Better Auth con email y contraseña, sesiones guardadas en la base y cookie `HttpOnly`. El plugin de admin aporta crear usuario y asignar contraseña (documentación de Better Auth vía Context7, leído el 2026-12-08).

- **Primer arranque:** el admin se crea a partir de `ADMIN_EMAIL` y `ADMIN_PASSWORD`. No hay pantalla de configuración que nadie pueda reclamar.
- **Recuperación:** el comando `reset-admin` dentro del contenedor.
- **Usuarios de cliente:** campo `must_change_password`, y el panel obliga a cambiarla antes de dejar hacer nada más.
- **Decisiones caras de revertir:** el ID de usuario es un UUID opaco (no el email); la organización es el cliente, con `client_id` en todo el dominio; la autorización se comprueba en el servidor objeto por objeto, tomando el cliente de la sesión y nunca de la petición; al archivar un cliente se invalidan sus sesiones.
- **Registro de cambios:** quién cambió qué contenido y cuándo.
- **Visitantes:** no pasan por Better Auth. Usan una sesión anónima con token opaco ([0003](0003-widget-shadow-dom-preact.md)).
- **MCP del admin:** token de portador que se genera en el panel, se guarda con hash y se puede revocar. Sin OAuth en la v1.
