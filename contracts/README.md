# Contratos de ¿you? (v1)

Un solo contrato, tres implementaciones que deben decir lo mismo:

| Pieza | Archivo | Papel |
| --- | --- | --- |
| Contrato legible por máquina | `contracts/openapi.yaml` | Fuente de verdad de rutas, estados y esquemas. |
| JSON Schema | `contracts/schemas/*.json` | Validación en CI o en un gateway, sin acoplarse a OpenAPI. |
| Backend | `backend/src/models.rs` (`Serialize`/`Deserialize` con `deny_unknown_fields`) | Implementación servidor. |
| Frontend | `src/types.ts` | Tipos espejo en TypeScript estricto. |
| Motor WASM | `wasm/you-graph/src/lib.rs` | Solo algoritmos; no conoce HTTP. |

## Convenciones que no se rompen

- **snake_case** en todo el JSON (`reply_count`, `thread_id`, `expires_at`, `ttl_seconds`).
- **Tiempo en segundos Unix** (enteros). El TTL se deriva: `expires_at - created_at <= 86_400`.
- **Nada de campos de identidad**: no hay `author`, `session`, `ip`, `user_agent` ni cookies.
  El único campo extra del cliente es `local?: boolean`, que añade la demo local y la API nunca envía.
- **Errores** siempre con el sobre `{"error":{"code","message","fields?"}}`.
- **Códigos de estado**: `200/201`, `404` (nunca existió), `410` (expiró), `413`, `422`, `429`, `503`.
- **Contenido**: siempre `application/json`; nunca `text/html`. El texto se devuelve tal cual se
  guardó (escapado en el cliente por React, no aquí).
- **Límites**: título ≤ 90, cuerpo ≤ 1 200 caracteres (Unicode, no bytes), citas ≤ 32,
  cuerpo HTTP ≤ 16 KiB (`YOU_MAX_BODY`), `limit` de feed ≤ 100.

## Ciclo TTL en el contrato

```text
POST /threads        → 201, expires_at = created_at + 86_400
POST /threads/{id}/posts → 201, expires_at = min(created_at + 86_400, hilo.expires_at)
GET  /threads/{id}   → 200 mientras now < expires_at
                     → 410 desde now >= expires_at (purga física)
                     → 404 si el id no pertenece a nada ni perteneció
GET  /posts/{id}     → igual, con la voz y su hilo
GET  /api/v1/ws      → evento { "type": "purged", "ids": [...], "at": ... } (solo ids)
```

La distinción 404/410 se apoya en la marca de secuencia global: un id ausente por debajo de la
marca es «existió y se purgó»; por encima, «nunca existió». La marca no guarda contenido y se
desvanece tras 48 h sin actividad (`you:seq` en Redis, `seq` en memoria).

## Sincronización

Cualquier cambio de contrato exige tocar, como mínimo:

1. `contracts/openapi.yaml` y el JSON Schema afectado.
2. `backend/src/models.rs` (+ prueba `thread_json_is_snake_case` o equivalente).
3. `src/types.ts`.
4. Si cambia el algoritmo de ranking/citas/TTL: `wasm/you-graph/src/lib.rs`,
   `src/engine/engine.ts` y `backend/src/ranking.rs` (las tres copias están fijadas por pruebas).

Verificación recomendada en CI:

```bash
cargo test --manifest-path backend/Cargo.toml
cargo test --manifest-path wasm/you-graph/Cargo.toml
npx tsc --noEmit && npm run build
npx @redocly/cli lint contracts/openapi.yaml   # opcional
```
