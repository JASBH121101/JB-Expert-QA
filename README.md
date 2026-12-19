# JB Expert QA — Estado del proyecto

**Checkpoint:** 2026-12-19  
**Repositorio:** `JASBH121101/JB-Expert-QA`  
**Rama base de referencia:** `main`  
**SHA de main verificado:** `f75b95744084f0ad4626eea7b1cdbe12dfd788ef`

> Este documento registra el estado comprobado del repositorio en la fecha indicada. No equivale a una certificación integral ni sustituye los artefactos de CI.

## Resumen ejecutivo

- La línea base de `main` incluye el laboratorio nativo de aislamiento Linux incorporado en PR #374.
- PR #375 está **OPEN / DRAFT**, no fusionado.
- En el HEAD revisado de PR #375 (`49a2c6635fab5ac66bf4094c6200c0b5c2023847`), Linux Node 22 y Node 24 pasan el laboratorio de frontera de seguridad.
- Windows Node 22 y Node 24 siguen fallando en la prueba de ejecución real dentro de AppContainer.
- El workflow **JB Engines Certification** todavía figura `in_progress`; no se declara certificación integral.
- Otros workflows del mismo SHA han pasado, incluidos Security QA, Security Guard multi-runtime, Linux cgroup v2, Core validation, NEXORA Threat Lab y validación de distribución NPM.

## Línea base y cambios

### PR #374 — Native OS security-boundary lab

- Integró pruebas nativas de aislamiento Linux con Bubblewrap.
- Cubre namespaces de usuario, montaje, PID y red, además de filesystem, procesos y limpieza.
- Su merge dejó la línea base de `main` en el SHA indicado arriba.
- La cobertura nativa equivalente de Windows no quedó resuelta con ese PR.

### PR #375 — Execute Linux adapters inside OS security boundary

- URL: https://github.com/JASBH121101/JB-Expert-QA/pull/375
- Estado: **OPEN / DRAFT**.
- Rama: `feat/linux-bubblewrap-runner-boundary`.
- HEAD revisado: `49a2c6635fab5ac66bf4094c6200c0b5c2023847`.
- Objetivo: ejecutar adaptadores dentro de una frontera de seguridad del sistema operativo y mantener la política fail-closed.

#### Resultados de CI observados en ese HEAD

| Workflow | Resultado |
|---|---|
| Block 7 — Auditor False-Positive and Quality Gate | SUCCESS |
| Security Guard multi-runtime validation | SUCCESS |
| Linux cgroup v2 containment lab | SUCCESS |
| NPM package distribution validation | SUCCESS |
| Security QA | SUCCESS |
| NEXORA Threat Lab Product Certification | SUCCESS |
| NEXORA Threat Lab product validation | SUCCESS |
| Core validation | SUCCESS |
| Windows Job Object resource containment | SUCCESS |
| Native OS security boundary lab | FAILURE |
| JB Engines Certification | IN_PROGRESS al momento de la consulta |

#### Detalle del fallo bloqueante

Run del laboratorio: `50494746436`.

- Linux namespaces / Node 22: SUCCESS.
- Linux namespaces / Node 24: SUCCESS.
- Windows Job Object regression and strict OS-boundary readiness / Node 22: FAILURE.
- Windows Job Object regression and strict OS-boundary readiness / Node 24: FAILURE.

En ambos jobs Windows, la prueba **“Windows AppContainer isolates the real adapter under a Job Object”** falla después de aproximadamente 50 segundos con:

`OS_SECURITY_BOUNDARY_LAUNCH_FAILED`  
`native OS security-boundary execution could not be prepared`

En la misma ejecución, las pruebas del controlador Windows Job Object pasan, incluidas las de límites nativos, terminación de procesos descendientes e integración con el process runner. Por tanto, el bloqueo observado está en la preparación/arranque de la ejecución AppContainer real, no en la validación básica del controlador Job Object.

Los logs no aportaron un artefacto JSON de diagnóstico: GitHub Actions indicó que no encontró el archivo de reporte esperado. La causa interna exacta del fallo de preparación todavía debe aislarse.

## Estado de certificación

**No certificado integralmente.** Los resultados verdes individuales no equivalen a certificación completa.

Mantener el criterio de evidencia por nivel:
- motor principal;
- cada rama y subrama;
- módulos y componentes;
- integraciones;
- motor completo;
- ecosistema completo.

Todo nivel sin evidencia reproducible suficiente debe permanecer **PENDING**. No convertir PENDING en PASS por inferencia ni por el estado verde general de CI.

## Próximos pasos técnicos

1. Mantener PR #375 sin merge hasta que el laboratorio nativo de frontera de seguridad pase en Linux y Windows.
2. Diagnosticar AppContainer en Windows Node 22 y 24 usando evidencia del launcher, broker, perfil administrado, ACL, startup y cleanup.
3. Hacer que el laboratorio produzca un reporte de diagnóstico incluso cuando falle la preparación, sin filtrar datos sensibles.
4. Reejecutar los workflows sobre el SHA exacto que contenga la corrección.
5. Revisar el resultado final de JB Engines Certification y la recertificación SCCM exacta antes de modificar cualquier estado de certificación.
6. Conservar el comportamiento fail-closed; no habilitar fallback inseguro para hacer pasar la prueba.
7. No fusionar PR #375 hasta que se cumplan los gates aplicables y exista evidencia suficiente.

## Restricciones de trabajo

- Cambios mediante ramas y Pull Requests; no escribir directamente en `main`.
- No reducir controles de seguridad ni umbrales de certificación.
- No declarar PASS sin evidencia reproducible.
- No introducir servicios, APIs o dependencias de pago.
- Mantener el alcance del motor separado de sus consumidores e integraciones.

## Historial reciente de referencia

- PR #366: SCCM hierarchy gate.
- PR #368: Visual QA typography counter.
- PR #369: Threat Lab readiness.
- PR #373: exact-SHA SCCM recertification.
- PR #374: Native OS security-boundary lab.
- PR #375: ejecución de adaptadores Linux dentro de la frontera de seguridad del SO (abierto, Draft, bloqueado por Windows AppContainer).

---

**Última verificación registrada:** 2026-12-19. Antes de actuar sobre este checkpoint, consultar de nuevo el HEAD de PR #375 y los workflows de su SHA actual; los resultados de CI pueden cambiar.
