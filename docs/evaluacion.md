# Protocolo de evaluación: walkthroughs y revisión con pares

El enunciado pide: *"task-based walkthroughs using real data, evidence for each requirement, and a small user or peer review where feasible"*. Se usan **las mismas 5 tareas** para dos cosas:

1. **Walkthrough del autor:** el autor resuelve cada tarea y guarda una captura. Es la evidencia por requisito.
2. **Revisión con pares:** de 1 a 3 compañeros resuelven las tareas sin ayuda.

**Qué es y qué no es.** Es una revisión informal con pares (estudiantes, no los usuarios objetivo). **No es un estudio con usuarios** y no permite generalizar. En el paper se reportan conteos ("2 de 3 participantes…") y observaciones, nunca porcentajes como si fueran una muestra.

Sitio: https://alsteve23.github.io/ec-homicide-shift/

---

## 1. Preparación (antes de cada participante)

- [ ] Abrir el sitio en Chrome, en una ventana de escritorio (≥ 1280 px de ancho).
- [ ] Recargar con **Ctrl+Shift+R**. Así la selección queda vacía, el periodo vuelve a 2021–2026 y la métrica a Tasa.
- [ ] Tener a mano un cronómetro (el del celular sirve) y la hoja de registro (sección 5).
- [ ] **Entre tareas no se recarga:** el participante sigue desde donde quedó.

## 2. Guion para leer al participante

> "Gracias por ayudarme. Voy a evaluar el dashboard, no a ti: si algo no se entiende, es un problema del diseño. Es un dashboard sobre homicidios intencionales en los cantones de Ecuador. Te voy a hacer 5 preguntas y tienes que responderlas usando la página. Por favor piensa en voz alta: dime qué buscas, qué miras y qué esperas que pase. No te puedo ayudar mientras respondes; al final te explico lo que quieras. No anoto tu nombre."

**No se explica el dashboard antes** ni se dice qué vista usar: se mide si se entiende solo, que es el criterio de éxito del proyecto. Si el participante pide ayuda, responder: *"¿Qué harías tú?"*. Si a los **3 minutos** no ha respondido, la tarea se marca como no completada y se pasa a la siguiente.

## 3. Tareas (leer en este orden)

| # | Req. | Pregunta (leer textual) |
|---|---|---|
| T1 | R2 | "¿Qué cantón tuvo el mayor aumento de su tasa de homicidios entre 2014–2018 y 2021–2026?" |
| T2 | R2 | "Mira solo el periodo 2014–2018. ¿Había algún cantón con una tasa de 40 o más homicidios por 100 mil habitantes?" |
| T3 | R1 | "Busca el cantón Durán. ¿Su violencia empezó a subir antes o después que la del país?" |
| T4 | R3 | "Compara Guayaquil, Durán y Quito. ¿Cuál tenía la tasa más alta en 2014–2018 y cuál la tiene en 2021–2026?" |
| T5 | R5 | "La tasa de Putumayo bajó de 37,9 a 19,3. ¿Podemos decir que la situación mejoró? ¿Por qué?" |

## 4. Respuestas esperadas y criterio

Cifras calculadas de `app/data/canton_anio.csv`, `canton_mes.csv` y `nacional_mes.csv` (tasas por 100 mil habitantes por año; 2026 = enero–agosto).

| # | Respuesta esperada | ✓ Correcta | ~ Parcial | Camino esperado |
|---|---|---|---|---|
| T1 | **Puebloviejo** (Los Ríos): 12,1 → 190,6, cambio +178,5. Siguen Quinsaloma (+115,5) y Las Naves (+113,0) | Puebloviejo | Otro de los 5 primeros (Quinsaloma, Las Naves, La Troncal, Huaquillas) | Mapa en modo "Cambio vs. 2014–2018" y clic en la clase "≥ +160" de la leyenda (desde el 6 dic queda solo Puebloviejo), o la pendiente más empinada en V3 |
| T2 | **No.** El máximo fue Camilo Ponce Enríquez, con 39,6. Ningún cantón llega a 40 (las tres clases más oscuras, desde 40, quedan vacías) | "No" tras mover el periodo a 2014–2018 | "No" sin haber movido el periodo (acierto por otra vía, p. ej. V3) | Arrastrar la franja inferior de la línea de tiempo a 2014–2018 y leer la leyenda del mapa (o hacer clic en "40 a < 80": no se resalta ningún cantón) |
| T3 | **Antes, entre 1 y 2 años.** Durán supera 20 en jun 2020 (el país en mar 2022) y 40 en ene 2022 (el país en abr 2023) | "Antes" | "Más o menos al mismo tiempo" o "antes" sin poder señalarlo en la línea | Seleccionar Durán (mapa con zoom, o V3) y comparar su línea con la nacional gris |
| T4 | Base: **Guayaquil** (7,5; Durán 6,1; Quito 4,7). Reciente: **Durán** (103,5; Guayaquil 64,2; Quito 8,2) | Ambas partes | Solo una de las dos | Seleccionar los tres y leer las etiquetas de V3 (o los tooltips con el periodo cambiado) |
| T5 | **No con seguridad:** los dos periodos se basan en menos de 20 víctimas (19 y 10), así que la tasa es inestable (tramado en el mapa, línea tenue o punteada en V3) | "No" mencionando pocas víctimas, tramado o inestabilidad | "No" sin una razón relacionada con la incertidumbre | Tooltip o leyenda del tramado en el mapa, o seleccionar Putumayo en V3 |

## 5. Hoja de registro (una por participante)

**Participante:** P__ · **Fecha:** ____ · **Formato:** en persona / llamada · **Carrera y semestre:** ____ (sin nombre)

| # | Resultado (✓ / ~ / ✗ / no completada) | Tiempo (mm:ss) | Vista o camino usado | Dudas, errores, frases textuales |
|---|---|---|---|---|
| T1 | | | | |
| T2 | | | | |
| T3 | | | | |
| T4 | | | | |
| T5 | | | | |

**Preguntas finales (anotar textual lo más posible):**
1. ¿Qué fue lo más confuso?
2. ¿Hubo algo que esperabas que pasara y no pasó?
3. ¿Qué cambiarías?

**Observaciones del evaluador:** por ejemplo, si descubrió el brush solo, si usó el zoom para encontrar Durán, si leyó la leyenda del tramado o si usó la pantalla completa.

## 6. Walkthrough del autor (evidencia por requisito)

Resolver las mismas 5 tareas en el sitio publicado y guardar una captura por tarea en `docs/eval/`, con nombres `T1_cambio.png`, `T2_brush.png`, `T3_duran.png`, `T4_comparacion.png` y `T5_putumayo.png`. En cada captura debe verse la respuesta (tooltip, etiquetas o leyenda). Además:

- [ ] Una captura de la línea de tiempo con el tramo 2026 punteado, para la parte de R5 que no cubren las tareas (datos preliminares).
- [ ] Los logs `[perf]` de la consola (F12) en el sitio publicado: carga de datos, primer render y actualización del mapa tras mover el brush. Es la evidencia del nivel de algoritmo de Munzner.

## 7. Después de las sesiones

- Pasar los resultados a `docs/paper_notas.md` (sección Evaluation): aciertos por tarea, tiempos y problemas observados, con el estado "demostrado (revisión informal con N pares)".
- Cada problema que se repita en 2 o más participantes es un hallazgo para el paper (y un candidato a mejora, si da el tiempo).
- No guardar nombres ni grabaciones. Si se graba la pantalla, pedir permiso antes y borrar la grabación después de transcribir las notas.
