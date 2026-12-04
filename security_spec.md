# Especificación de Seguridad Firestore (`security_spec.md`)

## 1. Invariantes de Datos y Control de Acceso
1. **Autenticación obligatoria**: Ninguna colección ni documento es accesible sin `request.auth != null`, salvo `get` sobre `/config/bootstrap` (booleano sin PII para detectar primera inicialización).
2. **Sin registro público**: La creación de documentos en `users/{userId}` está estrictamente restringida a usuarios con `rol == 'admin'` y `activo == true` en `users/{request.auth.uid}` (salvo creación atómica única del primer admin junto a `/config/bootstrap`).
3. **Aislamiento total del rol `persona_envio`**:
   - No tiene acceso alguno (`read` ni `write`) a `pedidos/{pedidoId}`, `envios/{envioId}`, `config/contadorEnvios` ni al listado `users`.
   - Solo puede leer (`get`) su propio documento `users/{request.auth.uid}` y consultar/actualizar documentos de `entregasNacex/{entregaId}` donde `existing().personaClave == personaClaveUsuario()`.
   - En `entregasNacex`, solo puede confirmar la transición única `Pendiente -> Entregado` escribiendo exclusivamente `estado: 'Entregado'`, `entregadoANacexEn == request.time`, `entregadoANacexPor`, `entregadoANacexUid == request.auth.uid` y `actualizadoEn == request.time`, sin poder modificar `bultos`, `envioId`, `pedidoId`, `personaClave`, `modificadoTrasEntrega` ni `registradoPor`.
4. **Control de acceso de `admin`, `operador` y `nacex`**:
   - `admin` y `operador` gestionan `pedidos`, `envios` y sincronizan `entregasNacex` (`Pendiente`/`Anulado`/metadatos/bultos). `operador` no puede marcar documentos de `entregasNacex` como `'Entregado'`, ni modificar pedidos/envíos ya `'Entregado'`, ni borrar documentos `entregasNacex` en estado `'Entregado'`.
   - `nacex` mantiene su flujo íntegro: consulta todos los envíos en estado `'Enviado'` (sin filtro `personasEnvio` ni `entregaPor`) y marca entregas al cliente en `envios` y `pedidos` sin acceder a `entregasNacex`.
5. **Aislamiento de PII de usuarios**: Un `operador`, `nacex` o `persona_envio` solo puede leer (`get`) su propio perfil `users/{request.auth.uid}` y no puede listar (`list`) ni modificar perfiles de terceros. Solo `admin` puede listar, crear, actualizar o borrar usuarios.
6. **Validación estricta de esquemas y tamaños**:
   - IDs estándar: `^[a-zA-Z0-9_\-]+$` (1..128 caracteres).
   - IDs de `entregasNacex`: `^[0-9]+__[a-z0-9 ._\-]+__[0-9]+$` (5..180 caracteres), coincidiendo exactamente con `envioId + '__' + personaClave + '__' + pedidoId`.
   - Toda cadena tiene límite `.size()` explícito; todas las listas tienen tope `.size()` (`<= 50` / `<= 100` / `<= 20` / `<= 10`).
   - Los timestamps `creadoEn`, `actualizadoEn` y `entregadoANacexEn` se validan contra `request.time`.

## 2. Payloads de Prueba ("Dirty Dozen")
1. **Usuario no autenticado**: Lectura o escritura en `/pedidos/1` o `/entregasNacex/1__ana__1` con `request.auth == null` -> `PERMISSION_DENIED`.
2. **`persona_envio` leyendo `envios` o `pedidos`**: Usuario con `rol == 'persona_envio'` intenta `get`/`list` sobre `/envios/1` o `/pedidos/1` -> `PERMISSION_DENIED`.
3. **`persona_envio` consultando otra persona**: Usuario con `personaClave == 'ana'` intenta `get` o `list` sobre `/entregasNacex` con `personaClave == 'luis'` o sin filtro `personaClave` -> `PERMISSION_DENIED`.
4. **`persona_envio` alterando bultos o `registradoPor`**: `persona_envio` intenta modificar `bultos` o añadir `registradoPor` al confirmar entrega en `entregasNacex` -> `PERMISSION_DENIED`.
5. **`persona_envio` reabriendo doc `Entregado` o `Anulado`**: `persona_envio` intenta actualizar un doc de `entregasNacex` cuyo `existing().estado != 'Pendiente'` -> `PERMISSION_DENIED`.
6. **Operador confirmando entrega a Nacex**: Usuario `operador` intenta cambiar `estado` de `entregasNacex` a `'Entregado'` -> `PERMISSION_DENIED`.
7. **ID compuesto manipulado en `entregasNacex`**: Creación de `/entregasNacex/99__ana__1` cuando `envioId == 1` -> `PERMISSION_DENIED`.
8. **Auto-registro público / escalada propia**: Un `operador` o `persona_envio` intenta crear o modificar su propio `rol` en `/users/{uid}` -> `PERMISSION_DENIED`.
9. **Campo fantasma ("Shadow Update")**: Escritura en `/pedidos/1`, `/envios/1` o `/entregasNacex/1__ana__1` añadiendo campo no permitido (ej. `personasEnvio`, `entregadoANacex`, `isApproved`) -> `PERMISSION_DENIED`.
10. **Falsificación de UID o timestamp**: Creación/confirmación con `entregadoANacexUid != request.auth.uid` o `actualizadoEn != request.time` -> `PERMISSION_DENIED`.
11. **Usuario desactivado**: Usuario con `activo == false` intenta leer o escribir en cualquier colección -> `PERMISSION_DENIED`.
12. **Modificación de pedido/envío entregado por operador**: Un `operador` intenta alterar un pedido o envío con `existing().estado == 'Entregado'` o borrar un `entregasNacex` con `existing().estado == 'Entregado'` -> `PERMISSION_DENIED`.
13. **Aislamiento de tickets (`ticketsEnvio`, `config/ticket`, `config/contadorTickets`)**:
    - `ticketsEnvio/{envioId}` solo es legible/creable/actualizable por `admin` y `operador` activos; solo `admin` puede borrar. `nacex` y `persona_envio` no tienen acceso alguno.
    - Los importes del ticket se validan en céntimos enteros: `totalAntesRedondeoCent == baseTotalCent + igiTotalCent`, `redondeoCent` en `[-99, 99]`, `totalCent == totalAntesRedondeoCent + redondeoCent`, `desgloseIgi` con clave `tipoIgi` (`0..100`), `preciosConIgi` (`bool`) y `reglaRedondeo` en `['0.10', '0.05', '1.00', 'ninguno']`.
    - `config/ticket` solo es legible por `admin` y `operador` activos, y solo modificable por `admin` (`logoDataUrl.size() <= 153600`, `reglaRedondeo` válida, `mostrarDesgloseIgi` booleano).
    - `config/contadorTickets` valida por clave `ultimaClave` (`^[0-9]{4}-[A-Z0-9_\-]+$`) que cada contador anual/serie solo pueda inicializarse en `1` o incrementarse exactamente en `+1`.
    - `nacex` o `persona_envio` leyendo `/ticketsEnvio/1` o `/config/ticket`, o `operador` modificando `/config/ticket` o saltando correlativo en `/config/contadorTickets` -> `PERMISSION_DENIED`.
14. **Eliminación masiva y auditoría inmutable (`registroEliminaciones`, `entregasNacex.envioEliminado`)**:
    - Solo `admin` activo puede eliminar documentos de `envios`, `ticketsEnvio`, borrar `entregasNacex` en estado `'Entregado'` o marcar `entregasNacex.envioEliminado = true`. `operador`, `nacex` y `persona_envio` reciben `PERMISSION_DENIED`.
    - `registroEliminaciones/{registroId}` solo permite `get`, `list` y `create` a `admin` activo (con `uid == request.auth.uid`, `fecha == request.time`, `envioIds.size() <= 1000` y `envioIds.size() == cantidadEliminada`), prohibiendo por completo `update` y `delete` para garantizar auditoría inmutable.
    - Un `operador`, `nacex` o `persona_envio` intentando leer o crear en `registroEliminaciones`, o un `admin` intentando actualizar/borrar un registro de auditoría -> `PERMISSION_DENIED`.

