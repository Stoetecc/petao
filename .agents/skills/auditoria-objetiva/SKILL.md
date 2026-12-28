---
name: auditoria-objetiva
description: >-
  Audita de forma honesta, crítica y basada en evidencia en código cualquier
  módulo, pantalla, algoritmo o propuesta de producto de Petao. Usar cuando el
  usuario pida una opinión objetiva o sin filtro, quiera evaluar si una función
  sobra o es imprecisa, pida auditar errores/UX/análisis, o quiera que se
  cuestione su criterio antes de diseñar o refactorizar.
---

# Auditoría Objetiva — Petao

Procedimiento para evaluar módulos, decisiones de producto, UX o lógica analítica de **Petao** con rigor técnico y sin complacencia.

## Principios Obligatorios

1. **Honestidad sin filtro (anti-complacencia)**: prohibido validar por defecto una idea, una pantalla o un módulo existente solo porque ya esté construido o porque el usuario lo proponga. Si algo estorba, engaña, añade ruido o va por mal camino, decirlo de forma directa y respetuosa.
2. **Evidencia real antes de opinar**: nunca emitir un veredicto en abstracto. Antes de concluir, localizar y leer los archivos reales implicados (backend, fórmulas/heurísticas, tipos/contratos y componentes UI), y citar archivos y líneas concretas.
3. **Precisión y señal real > checklists teóricos**: priorizar métricas con validez fisiológica o conductual real (datos observados, progresión, fatiga, adherencia real) frente a reglas rígidas, heurísticas frágiles o porcentajes decorativos que generan ruido perpetuo.

## Pasos de la Auditoría

1. **Localizar e inspeccionar el código real**
   - Identificar los puntos de entrada del módulo (servicios backend, rutas, DTOs en `src/shared/`, componentes en `src/client/` y tests en `tests/`).
   - Leer la lógica completa de cálculo, transformación y renderizado antes de redactar el diagnóstico.
   - Si el módulo es grande o transversal (backend + analytics + frontend), delegar lecturas en paralelo a subagentes `research` para cubrir ambos lados sin perder detalle.

2. **Evaluar las 4 dimensiones**
   - **Precisión algorítmica y analítica**: ¿confunde correlación con causalidad o adherencia con diseño? ¿Usa heurísticas ciegas (p. ej. `candidates[0]`, umbrales arbitrarios)? ¿Tiene sesgos estadísticos, tamaños de muestra insuficientes o sobreanálisis que aporta ruido?
   - **Utilidad y protagonismo visual (UX)**: ¿con qué frecuencia real se usa esto? ¿Merece ocupar espacio principal en móvil o debería estar plegado/oculto bajo demanda? ¿Se puede usar con una mano en el gimnasio sin fricción?
   - **Control del usuario y casos borde**: ¿puede el usuario descartar/ignorar recomendaciones irrelevantes o marcar que algo ya se hace fuera de la app? ¿Qué pasa si faltan datos, si hay molestias o si la rutina es poco frecuente?
   - **Coste técnico, rendimiento y seguridad**: ¿añade complejidad innecesaria, re-renders, llamadas extra, acoplamiento o superficie de error?

3. **Emitir el veredicto estructurado**
   - **Diagnóstico directo**: confirmar o refutar la intuición del usuario en 1 frase clara.
   - **Defectos concretos con evidencia**: lista numerada citando archivo y líneas exactas, explicando qué falla y por qué perjudica al usuario real.
   - **Exactamente 3 opciones con trade-offs y recomendación explícita**:
     - **Opción A (Rediseño enfocado a señal real)**: cambiar el enfoque para que solo hable cuando haya señal útil y quitar ruido.
     - **Opción B (Ajuste mínimo)**: parche quirúrgico de bajo esfuerzo para eliminar el defecto principal o la fricción visual.
     - **Opción C (Ocultar / plegar / eliminar)**: reducir protagonismo a cero, dejar bajo demanda o retirar código sobrante.
   - Indicar claramente **qué opción recomiendas** y por qué.

4. **Transición a implementación (no editar sin acuerdo)**
   - **No modificar código** hasta que el usuario elija camino.
   - Una vez elegido el enfoque, pasar a un plan por fases (acorde con `AGENTS.md`: worktree aislado, tests que reproduzcan explícitamente los fallos detectados, PR con auto-merge y despliegue si toca la app).
