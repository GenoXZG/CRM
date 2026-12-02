# Autenticación y auditoría de acceso

## Acceso y recuperación

- **Login.** La contraseña se almacena con scrypt y sal aleatoria. Una
  contraseña válida abre un desafío y envía un código de seis dígitos por
  Gmail SMTP. El código caduca a los cinco minutos, admite cinco intentos y
  se consume una sola vez. Hay una espera de un minuto para volver a solicitar
  un desafío pendiente.
- **Sesión.** La verificación emite un token aleatorio de 256 bits. MySQL
  conserva su hash SHA-256 y una caducidad absoluta de doce horas. Las cookies
  usan `HttpOnly` y `SameSite=Lax`. El perfil público fuerza `Secure`. El
  desafío se limita a `/login` y la sesión se aplica a `/`.
- **CSRF.** Todos los POST, PATCH y DELETE exigen un token firmado vinculado
  a las cookies del flujo. El servidor rota el estado durante las transiciones
  de autenticación y comprueba `Origin` y `Referer` cuando se envían. Los
  formularios usan `_csrf` y las solicitudes de JavaScript pueden enviar
  `X-CSRF-Token`. Las cargas multipart validan CSRF antes de persistir archivos.
- **Recuperación.** `/login/recuperar` responde de forma uniforme para
  direcciones válidas. El envío pasa por una cola acotada. La cookie cifrada
  con AES-256-GCM se limita a `/login/recuperar`. El código dura diez minutos,
  admite cinco intentos y tiene un solo uso. Al restablecer la contraseña,
  una transacción cambia el hash e invalida sesiones y desafíos. El siguiente
  acceso vuelve a requerir 2FA. Si se reinicia Express, las recuperaciones
  abiertas deben iniciarse de nuevo porque cambia la clave de la cookie.
- **Correo.** Configura `GMAIL_USER` y `GMAIL_APP_PASSWORD`. Los códigos de
  acceso y recuperación se envían al correo de la cuenta. `AUTH_2FA_TO`
  permite un destino compartido exclusivamente en el perfil `test`.

## Límites de solicitudes

| Operación | Por IP o red | Por cuenta en esa IP o red |
| --- | --- | --- |
| Login | 10 | 5 |
| Solicitar recuperación | 5 | 3 |
| Restablecer contraseña | 20 | — |

La ventana es de quince minutos. El limitador usa `request.ip`, agrupa
IPv6 por prefijo /64 y devuelve `429` con `Retry-After` al agotar la cuota.
Una contraseña válida reinicia el contador combinado de esa cuenta y red
antes de crear el desafío. Los contadores se acotan en memoria por
proceso, se pierden al reiniciar y no se comparten entre instancias.

## Cuentas y permisos

El esquema base y las migraciones explícitas preparan MySQL. Ejecuta
`npm run migrate` antes de arrancar Express. El administrador inicial se
crea con `CRM_ADMIN_EMAIL` y `CRM_ADMIN_PASSWORD` solo cuando la tabla de
usuarios está vacía. Consulta la [guía de producción](production-readiness.md).

Solo administradores gestionan cuentas. El servidor protege al último
administrador y revoca sesiones cuando cambian las credenciales, el rol o
el vínculo técnico. Un técnico debe estar activo y vinculado a su cuenta
para acceder a sus servicios asignados. Consulta la
[matriz de autorización](security-authorization-matrix.md) para los permisos
por ruta.

## Verificaciones reproducibles

Ejecuta desde el directorio del README. La auditoría usa el proyecto
`crm-auth-audit`, volúmenes separados, el puerto local 3031 y un proveedor
simulado. Con `--env-file /dev/null` se excluye el archivo de entorno habitual.
Usa estas contraseñas únicamente para el proyecto aislado.

~~~bash
export DOCKER_DB_PASSWORD=crm-audit-db-local
export DOCKER_DB_ROOT_PASSWORD=crm-audit-root-local
audit=(docker compose --env-file /dev/null -p crm-auth-audit -f compose.yaml -f docker/compose.auth-audit.yaml)

"${audit[@]}" build app
"${audit[@]}" up -d --wait db
"${audit[@]}" run --rm --no-deps app npm run migrate
"${audit[@]}" up -d --wait app
node tests/node/auth-audit.cjs
~~~

La auditoría de acceso termina probando la saturación del login. Reinicia
solo la app aislada antes de repetirla o ejecutar otra suite que requiera
iniciar sesión. Las pruebas Node invocan Compose por su cuenta, por lo que
deben conservarse el nombre del proyecto, los dos archivos Compose y las
variables de prueba durante la ejecución.

| Prueba | Cobertura |
| --- | --- |
| [Autenticación y roles](../tests/node/auth-audit.cjs) | Acceso anónimo, sesión, permisos, cuentas y ciclo del ticket |
| [Segundo factor](../tests/node/two-factor-audit.cjs) y [recuperación](../tests/node/password-recovery-audit.cjs) | Códigos, expiración, concurrencia, revocación y límites |
| [CSRF](../tests/node/csrf-flow-audit.cjs) y [limitador](../tests/node/rate-limit-audit.cjs) | Transiciones de sesión, origen y cuotas |
| [Migraciones](../tests/node/migrations-audit.cjs) y [administración](../tests/node/admin-management-audit.cjs) | Esquema, alta inicial y protección del último administrador |

Para [Postman](../tests/postman/crm.postman_collection.json), configura
`baseUrl` en `http://127.0.0.1:3031` y completa las dos solicitudes de acceso
con las credenciales de prueba del [overlay](../docker/compose.auth-audit.yaml)
y el código del correo simulado. Después ejecuta las demás solicitudes. El
mock deja el último mensaje en `/tmp/crm-auth-test-mail.json` dentro del
contenedor de auditoría. Para [k6](../tests/k6/smoke.js), exporta en
`CRM_SESSION` el valor de la cookie `crm_session` verificada y ejecuta
`k6 run -e BASE_URL=http://127.0.0.1:3031 tests/k6/smoke.js`. El smoke
conserva la sesión. Mantén códigos, contraseñas y cookies fuera de Git.

La [auditoría de navegador](../tests/node/browser-security-audit.cjs) requiere
Chromium y Playwright, un proxy TLS de prueba con certificado y clave
(`CRM_BROWSER_TLS_CERT`, `CRM_BROWSER_TLS_KEY`) y una instancia aislada en
perfil público con CSP obligatoria. Usa credenciales y certificados de ensayo.

Al terminar, detén el proyecto aislado con `"${audit[@]}" stop`.
