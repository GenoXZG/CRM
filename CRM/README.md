# CRM de servicios técnicos

Aplicación web para organizar servicios técnicos, desde la creación del ticket
hasta su cierre. Usa Node.js 22, TypeScript, Express, EJS y MySQL 8.4.

## Funcionamiento general

- El panel muestra la agenda, los servicios pendientes y la carga de trabajo.
  El asistente de configuración guía el alta de catálogos y del primer ticket.
- Administradores y coordinadores gestionan clientes, técnicos, inventario y
  tickets. Los técnicos consultan sus servicios asignados y pueden finalizarlos
  según sus permisos. La administración de cuentas corresponde a los administradores.
- Cada ticket reúne la ubicación del servicio, el técnico asignado, las
  unidades y sus equipos y accesorios. El detalle incluye comentarios,
  evidencias fotográficas privadas e historial. El listado admite exportación CSV.
- El acceso usa contraseña y un código por correo. El mismo servicio SMTP
  permite recuperar la contraseña.

## Configuración inicial

Con Docker y Docker Compose instalados, copia la plantilla de configuración
desde el directorio de este README.

```bash
cp .env.example .env
```

Completa `DOCKER_DB_PASSWORD` y `DOCKER_DB_ROOT_PASSWORD` para MySQL, y
`CRM_ADMIN_EMAIL` y `CRM_ADMIN_PASSWORD` para crear el administrador en una
base sin usuarios. Configura `GMAIL_USER` y `GMAIL_APP_PASSWORD` con la cuenta
remitente y su contraseña de aplicación para habilitar el acceso por 2FA y la
recuperación. Mantén `.env` fuera de Git.

### Arranque con Docker

```bash
docker compose build app
docker compose up -d --wait db
docker compose run --rm --no-deps app npm run migrate
docker compose up -d --wait app
```

Abre [el CRM local](http://localhost:3030). Puedes cambiar el puerto en
`CRM_HTTP_PORT`. Una instalación nueva carga el esquema sin datos ficticios.
Para probar con datos de demostración y correo simulado, consulta la
[auditoría de acceso](docs/login-audit.md).

### Arranque sin Docker

Usa Node.js 22 y MySQL 8.4. Configura las variables `DB_*` del archivo
`.env` y aplica [el esquema base](docker/mysql/init/001-schema.sql) si la
base está vacía.

```bash
npm ci
npm run build
npm run migrate
npm start
```

## Diagramas de arquitectura y datos

### Arquitectura de despliegue

```mermaid
flowchart TB
    U["Usuario / Navegador"]
    DNS["No-IP - DNS dinámico"]
    FW["Router / Firewall"]
    AP["Apache - HTTPS / Proxy inverso"]

    subgraph HOST["Ubuntu Server"]
        AP
        subgraph DOCKER["Docker Compose"]
            APP["CRM - Node.js + Express + TypeScript"]
            DB[("MySQL 8.4")]
            FILES[("Volumen uploads")]
        end
    end

    MAIL["Gmail SMTP"]
    MAP["OpenStreetMap - mapas"]

    U -.->|"Leaflet: carga de teselas"| MAP
    U --> DNS
    DNS --> FW
    FW -->|"HTTPS 443"| AP
    AP -->|"127.0.0.1:3030"| APP
    APP -->|"Sequelize"| DB
    APP -->|"Evidencias"| FILES
    APP -->|"Nodemailer"| MAIL
```

### Entidad-relación

```mermaid
erDiagram
    Cliente ||--o{ Tickets : solicita
    Tecnicos |o--o{ Tickets : atiende
    Tickets ||--o{ Unidades : contiene
    Tickets |o--o{ Ticket_fotos : almacena
    Tickets ||--o{ ticket_historial : registra
    Equipos_catalogo ||--o{ Equipos : clasifica
    Unidades_catalogo ||--o{ Unidades : clasifica
    Equipos o|--o| Unidades : asignado_a
    Unidades ||--o{ Unidad_Accesorio : tiene
    Accesorios_catalogo ||--o{ Unidad_Accesorio : identifica
    Tecnicos o|--o| usuarios : vinculado
    usuarios |o--o{ ticket_historial : realiza

    Cliente {
        int ID_cliente PK
        varchar Nombre_empresa
        varchar Encargado
    }

    Tecnicos {
        int ID_Tecnico PK
        varchar Nombre_tecnico
        enum Estatus_tecnico
    }

    Tickets {
        int ID_ticket PK
        int ID_cliente FK
        int ID_tecnico FK
        enum Tipo_servicio
        enum Estatus_servicio
        int Numero_unidades
        datetime Fecha_servicio
        datetime Fecha_cierre
    }

    Unidades {
        int ID_unidad PK
        int ID_ticket FK
        int ID_equipo FK
        int ID_Unidad_modelo FK
        varchar Placa_unidad
    }

    Equipos {
        int ID_equipo PK
        int ID_equipo_modelo FK
        varchar IMEI
        enum Estatus_equipo
    }

    Equipos_catalogo {
        int ID_equipo_modelo PK
        varchar Marca_equipo
        varchar Modelo_equipo
    }

    Unidades_catalogo {
        int ID_Unidad_modelo PK
        varchar Marca_unidad
        varchar Modelo_Unidad
    }

    Accesorios_catalogo {
        int ID_accesorio_modelo PK
        varchar Nombre_accesorio
    }

    Unidad_Accesorio {
        int ID_unidad PK,FK
        int ID_accesorio PK,FK
    }

    Ticket_fotos {
        int ID_foto PK
        int ID_ticket FK
        varchar Ruta_archivo
    }

    usuarios {
        int id PK
        varchar correo
        varchar rol
        int id_tecnico FK
    }

    ticket_historial {
        bigint id PK
        int id_ticket FK
        int id_usuario FK
        varchar evento
        json cambios
    }
```

### Secuencia de creación de un ticket

```mermaid
sequenceDiagram
    autonumber

    actor U as Usuario
    participant W as Interfaz Web
    participant C as Ticket Controller
    participant S as Ticket Service
    participant R as Repositorios
    participant DB as MySQL

    U->>W: Completa formulario
    W->>C: POST /add_ticket

    Note over W,C: Sesión y CSRF verificados por middleware

    C->>C: Verificar cliente obligatorio
    C->>S: createTicket(datos)

    S->>S: Validar campos y tipos

    S->>R: Iniciar transacción
    R->>DB: BEGIN

    S->>R: Buscar cliente
    R->>DB: SELECT Cliente
    DB-->>R: Resultado
    R-->>S: Cliente

    opt Técnico seleccionado
        S->>R: Verificar técnico activo
        R->>DB: SELECT Tecnicos
        DB-->>R: Resultado
        R-->>S: Técnico
    end

    alt Datos válidos
        S->>R: Crear ticket
        R->>DB: INSERT Tickets
        DB-->>R: Ticket creado
        R->>DB: COMMIT
        R-->>S: Ticket
        S-->>C: Ticket creado
        C-->>W: HTTP 201 o redirección
        W-->>U: Muestra detalle del ticket
    else Error de validación
        S-->>C: Error de negocio
        C-->>W: Respuesta de error
        W-->>U: Informa el problema
    end
```

### Casos de uso por perfil

Este diagrama complementa el modelo de datos y la secuencia de creación de
tickets: resume **qué puede hacer cada perfil**, sin detallar los endpoints.
Mermaid no tiene un tipo nativo de casos de uso UML; se representan mediante
un diagrama de flujo agrupado por permisos.

```mermaid
flowchart LR
    A["Administrador"]
    C["Coordinador"]
    T["Técnico"]

    subgraph COM["Común a los tres perfiles"]
        direction TB
        LOGIN(["Iniciar sesión con 2FA"])
        RECOVERY(["Recuperar contraseña"])
        DASH(["Consultar dashboard"])
        LOGOUT(["Cerrar sesión"])
    end

    subgraph GEST["Gestión: administrador y coordinador"]
        direction TB
        PEOPLE(["Gestionar clientes y técnicos"])
        INVENTORY(["Gestionar inventario y catálogos"])
        TICKETS(["Crear, editar y reabrir tickets"])
        ASSIGN(["Asignar técnicos, unidades y equipos"])
        EVIDENCE(["Cargar evidencias fotográficas"])
        FINISH(["Finalizar tickets"])
        EXPORT(["Exportar tickets a CSV"])
    end

    subgraph ADMIN["Exclusivo de administrador"]
        USERS(["Administrar usuarios"])
    end

    subgraph TECH["Técnico: servicios asignados"]
        OWN(["Consultar sus tickets y evidencias"])
        CLOSE(["Finalizar sus tickets"])
    end

    A --> COM
    A --> GEST
    A --> ADMIN
    C --> COM
    C --> GEST
    T --> COM
    T --> TECH
```

El técnico solo puede consultar y finalizar **sus propios tickets**.
Administradores y coordinadores gestionan la operación general; la
administración de cuentas de usuario queda reservada al administrador.
Para permisos por endpoint, consulta la
[matriz de autorización](docs/security-authorization-matrix.md).

## Pruebas y operación

- Para validar cambios locales ejecuta `npm run typecheck` y `npm run build`.
  Las suites HTTP están en [Postman](tests/postman/crm.postman_collection.json)
  y [k6](tests/k6/smoke.js). Usa una instancia aislada, un ticket de demo y
  una sesión de administrador o coordinador.
- Para desplegar detrás de Apache o preparar respaldos y restauraciones,
  consulta [la guía de producción](docs/production-readiness.md).
- Para revisar el alcance de cada rol, consulta
  [la matriz de autorización](docs/security-authorization-matrix.md).
