# Invent Tokens

**Mide a dónde se van tus tokens de Claude Code, encuentra el desperdicio y te dice cuánto ahorras si lo recortas.**

Un comando, sin dependencias, 100 % local. Hecho por [Invent Agency](https://inventagency.co) y regalado a la comunidad.

> 🇬🇧 English summary [below](#english).

```bash
npx invent-tokens
```

o, desde el repositorio:

```bash
node bin/invent-tokens.js
```

Requiere Node 18 o superior. No instala nada y no envía nada a ningún servidor.

## Qué responde

1. **¿Cuánto gasté y en qué?** Entrada, salida, caché escrita y caché leída por día, modelo, proyecto, sesión, herramienta y subagente.
2. **¿Cuánto pesa lo que viaja en cada petición antes de que yo escriba nada?** `CLAUDE.md` y lo que importa con `@`, definiciones de herramientas, servidores MCP, lista de skills y de agentes, cada uno con sus tokens y su costo.
3. **¿Dónde está el desperdicio?** Sesiones demasiado largas, caché rota, instrucciones infladas, servidores MCP y skills que no se usan, resultados de herramienta gigantes, archivos releídos, modelo caro haciendo trabajo mecánico y subagentes que gastan más en arrancar que en trabajar.
4. **¿Qué recorto primero?** Una lista ordenada por ahorro, con la cifra al lado.

## Ejemplo (datos de mentira)

```text
Invent Tokens · A dónde se van tus tokens de Claude Code  (últimos 30 días)

Veredicto
  Gastaste $130 (a precio de API) en 1,341 peticiones. Se puede recuperar cerca del 69 %: unos $89.04.

  Nota Invent: 31/100 (D)  100 menos el % del gasto que es recuperable

Qué recortar, ordenado por ahorro
  1. Caché rota: se volvió a pagar el contexto completo
     ALTO · ahorro $26.64 (20.6 % del gasto) · cuesta $38.05 · medido
     15 veces. 15 por dejar la sesión quieta más de lo que dura la caché…
     → Si vuelves a una sesión grande después de una pausa larga, es más barato abrir una nueva con un resumen.

  6. Instrucciones que se cargan en cada petición y pesan demasiado
     MEDIO · ahorro $5.08 (3.9 % del gasto) · cuesta $10.16 · medido
     /home/ana/notas/INDICE-MEMORIA.md: 17 mil ($10.16). Son 39 % del arranque.

Contexto fijo: qué viaja en cada petición
  componente                          tokens  % del arranque
  /home/ana/notas/INDICE-MEMORIA.md   17 mil          39.2 %
  Herramientas integradas            6.3 mil          14.2 %
  MCP · tracker (sin uso)            4.7 mil          10.7 %
```

El informe completo de ejemplo está en [`docs/demo.html`](docs/demo.html). Puedes generarlo tú con `npx invent-tokens --demo --html`.

## Uso

| Opción | Qué hace |
|---|---|
| `--days <n>` | Periodo en días (por defecto 30) |
| `--all` | Todo el historial |
| `--project <txt>` | Solo proyectos cuyo nombre contenga ese texto |
| `--html [ruta]` | Guarda el informe en HTML (un solo archivo, sin scripts ni recursos externos) |
| `--json [ruta]` | Imprime el informe en JSON, o lo guarda en la ruta |
| `--full` | Tablas completas |
| `--anon` | Oculta nombres de proyectos, archivos y conectores, para compartir capturas |
| `--lang <es\|en>` | Idioma |
| `--dir <ruta>` | Otra carpeta de transcripciones |
| `--prices <ruta>` | Precios propios en JSON |
| `--no-cache` | No usar la caché local |
| `--demo` | Corre sobre datos de mentira |

## Métricas Invent

| Métrica | Qué es | Por qué importa |
|---|---|---|
| **Peso de arranque** | Tokens que se cargan antes de tu primera palabra | Es lo que pagas por abrir cada sesión y cada subagente |
| **Impuesto fijo** | % del gasto que se va en reenviar ese arranque en cada petición | Es el desperdicio más silencioso: no depende de lo que hagas |
| **Contexto por petición** | Mediana, 10 % más pesado y máximo | Cada petición paga todo lo que la sesión lleva encima |
| **Lectura de caché** y **rupturas** | Cuánto llegó desde caché y cuántas veces hubo que reescribirlo todo | Una ruptura cobra el contexto completo otra vez |
| **Costo por instrucción tuya** | USD por cada mensaje que escribes | Un mensaje dispara muchas peticiones |
| **Peso muerto** | Tokens por petición en servidores, skills y agentes que no usaste | Se puede apagar sin perder nada |
| **Nota Invent** | 100 menos el % del gasto que es recuperable | Un número para saber si vas mejorando |

## Cómo se calcula

- **Fuente.** Las transcripciones locales de Claude Code (`~/.claude/projects/**/*.jsonl`, incluidos los subagentes). Cada respuesta trae su consumo real (`usage`); los mensajes repetidos entre archivos se cuentan una sola vez.
- **USD.** Costo equivalente a tarifa pública de la API ([`src/pricing.js`](src/pricing.js)). Con suscripción no pagas eso, pero es la vara para comparar pesos entre modelos y tipos de token.
- **Contexto fijo medido, no estimado.** Las versiones recientes de Claude Code guardan en la transcripción lo que de verdad se envió: prompt de sistema, definiciones de herramientas y los bloques de instrucciones. Invent Tokens lo desglosa y lo **calibra contra el consumo real** de la primera petición de la sesión, así que sabe cuántos caracteres pesa un token en tu máquina. Si tu versión no guarda eso, mide los `CLAUDE.md` en disco y lo avisa.
- **Costo de un resultado de herramienta.** Lo que cuesta escribirlo en caché más lo que cuesta arrastrarlo en cada petición siguiente hasta que la sesión compacta o termina.
- **Ruptura de caché.** Una petición que reescribe más de la mitad del contexto sin ser la primera ni venir de una compactación.
- **Sesión demasiado larga.** Lo que pesa el contexto por encima de «arranque + 150 mil tokens».

### Supuestos del ahorro

El ahorro no es todo el desperdicio: a cada uno se le aplica un factor de «alcanzable» ([`src/diagnose.js`](src/diagnose.js)).

| Desperdicio | Alcanzable | Etiqueta |
|---|---|---|
| Sesiones largas | 60 % | estimado |
| Caché rota | 70 % | medido |
| Instrucciones grandes (más de 3 mil tokens) | 50 % | medido |
| Servidores MCP sin uso | 100 % | medido |
| Skills y agentes sin uso | 80 % | medido |
| Resultados gigantes (solo el exceso sobre 2.500 tokens) | 100 % | estimado |
| Relecturas | 80 % | estimado |
| Trabajo mecánico en modelo caro | 50 % del techo | techo |
| Subagentes que gastan en arrancar | 50 % | estimado |

«Medido» sale directo de los datos; «estimado» depende de un supuesto razonable; «techo» es lo máximo posible, no lo esperable. Los ahorros se pueden solapar un poco entre sí: tómalos como orden de prioridad, no como contabilidad exacta.

## En qué se diferencia

Hay muy buenas herramientas y esta no intenta reemplazarlas:

- **[ccusage](https://github.com/ryoppippi/ccusage)** es la referencia para contabilidad: gasto por día, mes, sesión y bloques de 5 horas, en vivo y en la barra de estado. Si solo quieres saber cuánto llevas, úsala.
- **Auditores de configuración** (token-optimizer, claudectx, ctxcraft, la skill context-budget) revisan `CLAUDE.md`, skills y MCP en disco y estiman su peso.
- **Analizadores de historial** (tokenomics, claude-context-optimizer) buscan patrones de desperdicio en las sesiones.

Invent Tokens junta las tres cosas y agrega lo que no encontramos en ninguna:

1. **Mide el contexto fijo que de verdad viajó**, calibrado contra el consumo real, en vez de estimar «unos 500 tokens por herramienta».
2. **Cruza configuración con uso**: no dice «tienes 40 servidores MCP», dice cuáles no llamaste ni una vez en el periodo y cuánto te costó cargarlos.
3. **Cada recomendación trae su cifra**, calculada sobre tu propio historial, y están ordenadas por ahorro.
4. **Cobra el arrastre**: un resultado de herramienta no cuesta solo cuando llega, cuesta en cada petición que lo carga después.
5. **Subagentes con su costo de arranque**, para saber cuándo delegar sale más caro que hacerlo en la sesión.

## Privacidad

- Todo corre en tu máquina. No hay red, telemetría ni dependencias.
- La caché local (`~/.cache/invent-tokens`) guarda solo cifras, nombres de herramienta y huellas; nunca el texto de tus conversaciones.
- Los informes sí muestran nombres de proyectos, títulos de sesión y rutas de tus archivos de instrucciones. Para compartirlos usa `--anon`.

## Límites conocidos

- No lee el porcentaje de tu cuota de suscripción: Anthropic no lo deja en disco. El costo equivalente es la mejor aproximación.
- El desglose del contexto fijo sale de la sesión más reciente; si cambiaste la configuración a mitad del periodo, el costo por componente es aproximado.
- «Trabajo mecánico» y «subagentes» son heurísticas; por eso van marcadas.
- Probado con Claude Code 2.1. Formatos más viejos de transcripción dan menos detalle del contexto fijo.

## Desarrollo

```bash
npm test          # pruebas (node --test, sin dependencias)
npm run demo      # corre sobre datos de mentira
```

El código está en `src/`: `extract.js` lee una transcripción, `fixed.js` desglosa el contexto fijo, `aggregate.js` calcula consumo y desperdicio, `diagnose.js` arma métricas y recomendaciones, `report-*.js` los informes.

## English

**Invent Tokens** measures where your Claude Code tokens go, finds the waste, and tells you how much you save by cutting it. One command, zero dependencies, fully local.

```bash
npx invent-tokens --lang en
```

It reads your local transcripts and reports spend by day, model, project, session, tool and subagent; breaks down the fixed context sent on every request (instructions, tool definitions, MCP servers, skills, agents), calibrated against real usage; and ranks what to cut by savings. Use `--html` for a single-file report, `--json` for machine output, `--anon` before sharing, `--demo` to try it on fake data.

## Licencia

MIT © Invent Agency
