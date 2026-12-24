# Changelog

All notable changes to Duovra are documented here. Older entries keep their original language.

## 1.0.39

**A Living Office & Quota-Smart Bots**

### Español

- **Una Oficina con vida.** El ritmo de cada bot sale de lo que hace de verdad: piensa, lee, edita o espera a un comando, cada fase con su postura y un pequeño icono junto a su nombre. Entre medias se estira, bebe un sorbo o mira a un compañero, cada uno a su ritmo; tras un buen rato de trabajo se acerca a la cafetería o a la pizarra, y cuando el Líder pasa un encargo, los dos se miran y asienten. Con la ventana en segundo plano o con movimiento reducido, los gestos se detienen.
- **Una Oficina que responde.** Pasa el ratón por un bot para ver su rol, su estado y el paso en el que está. Con un clic te saluda y abre su ficha, desde donde puedes pasarle un café; con doble clic vas directo a su chat o a su sala. Las lámparas se atenúan y se apagan, la cafetera se pone en marcha y la pizarra gana notas.
- **Cada estancia, con su carácter.** El Estudio, las salas de equipo, la Cafetería y la Sala de Juegos estrenan decoración. Además, colas y accesorios vuelven a su sitio, las manos caen sobre el teclado en todas las orientaciones, las lámparas ya no tapan caras ni nombres, los adornos de mesa no se cruzan con los portátiles y el sofá y el sillón de la Cafetería están redibujados.
- **Google, también en Bots y Salas.** Elige modelos de Google (Antigravity CLI) para tus bots, para los miembros de una sala o como proveedor predeterminado. Antigravity limita los permisos por categoría (escritura, comandos, MCP y acceso fuera de su carpeta) y no permite revisar cada comando antes de ejecutarlo; Duovra te lo indica al elegir el nivel de permisos.
- **Bots que cuidan tu cuota.** Los bots de Claude Code tienen un tope de pasos seguidos por turno: al alcanzarlo, la tarea se pausa, conserva lo hecho y espera a que pulses «Continuar». Dentro de un equipo ya no pueden abrir subagentes por su cuenta, y al recibir correcciones siguen en la misma sesión en lugar de releerlo todo. Si un equipo se queda sin cuota, la sala te muestra las entregas que ya existen sin gastar más tokens.
- **«Sin cuota» ya no es «Te necesita».** Quedarse sin cuota tiene ahora su propio estado, en reposo y con la hora de renovación cuando se conoce. «Te necesita» queda para lo que depende de ti, como un permiso o una pregunta. En el chat, el aviso de cuota es más breve y solo menciona la continuación automática si el último turno falló por eso.
- **Los tokens de Google, bien contados.** Al reanudar una sesión, Antigravity informa del total acumulado y Duovra lo sumaba entero en cada turno. Ahora cuenta solo lo que consume cada uno. **El histórico se corrige solo al actualizar, así que verás cifras más bajas en turnos anteriores de Google.** Cambia el recuento de Duovra, no lo que has consumido.
- **Un chat más pulido.** El pie de cada respuesta resume los tokens en formato compacto y en tu idioma, con el desglose al pasar el ratón. El Líder muestra una sola cabecera mientras piensa, vuelven las luces del fondo tras el compositor y la mascota se queda a su lado con la barra lateral abierta o cerrada.

### English

- **An Office that feels alive.** Each bot’s rhythm comes from what it is really doing: thinking, reading, editing or waiting for a command, each phase with its own posture and a small icon next to its name. In between, bots stretch, take a sip or glance at a teammate, each at its own pace; after a good stretch of work they walk to the café or the whiteboard, and when the Leader hands over a task, both look at each other and nod. With the window in the background or reduced motion on, gestures stop.
- **An Office that responds.** Hover over a bot to see its role, its status and the step it is on. Click and it waves and opens its card, where you can hand it a coffee; double-click to go straight to its chat or room. Lamps dim and switch off, the coffee machine starts up and the whiteboard collects notes.
- **Every room has its own character.** The Studio, team rooms, café and game room have new decoration. Tails and accessories are also back in place, hands land on the keyboard in every orientation, lamps no longer cover faces or names, table ornaments stay clear of laptops, and the café sofa and armchair have been redrawn.
- **Google, now in Bots and Rooms.** Pick Google models (Antigravity CLI) for your bots, for room members or as the default provider. Antigravity limits permissions by category (writes, commands, MCP and access outside its folder) and cannot review each command before it runs; Duovra tells you so when you choose the permission level.
- **Bots that look after your quota.** Claude Code bots have a cap on consecutive steps per turn: when they reach it, the task pauses, keeps the work done and waits for you to press “Continue”. Inside a team they can no longer open subagents on their own, and when they receive corrections they stay in the same session instead of rereading everything. If a team runs out of quota, the room shows you the deliverables that already exist without spending more tokens.
- **“Out of quota” is no longer “Needs you”.** Running out of quota now has its own resting state, with the reset time when it is known. “Needs you” is kept for what depends on you, such as a permission or a question. In the chat, the quota notice is shorter and only mentions automatic continuation if the last turn failed because of it.
- **Google tokens, counted right.** When a session resumes, Antigravity reports the running total and Duovra was adding all of it to every turn. It now counts only what each turn uses. **Your history is corrected automatically when you update, so you will see lower figures for earlier Google turns.** What changes is Duovra’s count, not what you have used.
- **A more polished chat.** The footer of each reply sums up tokens in a compact format and in your language, with the breakdown on hover. The Leader shows a single header while thinking, the background lights are back behind the composer, and the mascot stays by its side with the sidebar open or closed.

## 1.0.38

**The Office & a Cleaner Chat**

### Español

- **La Oficina.** Bots se abre ahora en un plano 2.5D de tu equipo, que crece con él: escritorios, una sala por equipo, Sala de Juegos y Cafetería. Cada bot está donde dice su estado: trabaja en su escritorio, se reúne con su portátil en la mesa de la sala o descansa entre ping-pong, recreativas, consola y ajedrez. Desde su ficha abres el chat, detienes la tarea o respondes a un permiso.
- **Un chat más limpio.** Las respuestas se leen en una sola columna y los pasos se agrupan en una cápsula plegada, con los errores y rechazos dentro; solo un permiso pendiente se despliega solo. Durante un turno, el compositor tiene un único botón: «Detener» y, al escribir, la acción elegida; con texto, detienes con Escape o desde su menú. Las imágenes se abren en un visor con zoom y galería.
- **Adiós a Workbench y Live Preview.** Se retiran el panel lateral, la vista previa integrada, el comando /diff y las acciones de Git que vivían en él: preparar cambios, commit, push y pull request. Los diffs y las salidas siguen dentro de cada paso del chat, y los archivos citados se abren con la aplicación predeterminada del sistema.
- **Ajustes nuevos, con buscador.** Categorías a la izquierda, filas uniformes a la derecha y lo técnico plegado en «Avanzado», en Graphite Glass. Pulsa Ctrl+F dentro de Ajustes, escribe y salta a la fila exacta. Tus ajustes se conservan.
- **El coste de Claude, con la tarifa correcta.** Claude Code guarda la caché durante 1 hora, que cuesta 2 veces la entrada, y Estadísticas la contaba con la tarifa de 5 minutos (1,25 veces). **El coste histórico de Claude se recalcula con la tarifa de 1 hora, así que verás importes más altos también en turnos anteriores.** Cambia la estimación de Duovra, no lo que has consumido ni lo que te cobra Anthropic. Además, «Entrada nueva» incluye la creación de caché y «Caché leída» es solo lo reutilizado.
- **Bots, Salas y Estadísticas, más simples.** Seguimos la simplificación de la 1.0.37: Estadísticas agrupa cada modelo en una sola fila con su nombre formal, sin separarlo por esfuerzo, ventana ni fecha; el resumen de cada sala se lee sin marcas de formato, y los avatares ya no recortan orejas ni accesorios.
- **Solo Windows y Linux.** La 1.0.37 es la última versión para macOS. Si la tienes instalada, seguirá funcionando, pero sin actualizaciones: al buscarlas a mano verás que no se pudo consultar el canal.

### English

- **The Office.** Bots now opens on a 2.5D floor plan of your team that grows with it: desks, a room per team, a game room and a café. Each bot is where its status says: working at its desk, meeting around the table with its laptop, or taking a break with ping-pong, arcade machines, a console and chess. From its card you can open the chat, stop the task or answer a permission request.
- **A cleaner chat.** Replies read in a single column and steps are grouped in a folded capsule, with errors and rejections inside; only a pending approval opens on its own. During a turn the composer has a single button: “Stop” and, as you type, the chosen action; with text in the box, stop with Escape or from its menu. Images open in a viewer with zoom and a gallery.
- **Goodbye to Workbench and Live Preview.** The side panel, the built-in preview, the /diff command and the Git actions that lived there (staging, commit, push and pull request) are gone. Diffs and output remain inside each step in the chat, and mentioned files open with your system’s default app.
- **New Settings, with search.** Categories on the left, uniform rows on the right and technical options folded under “Advanced”, in Graphite Glass. Press Ctrl+F inside Settings, type and jump to the exact row. Your settings are kept.
- **Claude costs at the right rate.** Claude Code keeps its cache for 1 hour, which costs 2 times the input price, and Statistics was counting it at the 5-minute rate (1.25 times). **Past Claude costs are recalculated at the 1-hour rate, so you will see higher amounts for earlier turns too.** What changes is Duovra’s estimate, not what you have used or what Anthropic charges you. Also, “New input” now includes cache creation and “Cache read” is only what was reused.
- **Simpler Bots, Rooms and Statistics.** Building on the 1.0.37 simplification: Statistics groups each model in a single row under its formal name, without splitting it by effort, window or date; room summaries read without formatting marks, and avatars no longer crop ears or accessories.
- **Windows and Linux only.** 1.0.37 is the last version for macOS. If you have it installed it will keep working, but without updates: checking manually will report that the update channel could not be reached.

## 1.0.37

**Clarity & Control**

### Español

- **Los tokens de entrada de Claude Code, completos.** Claude Code reutiliza en caché casi todo el contexto, y Duovra solo mostraba como entrada la parte nueva: a menudo, unos pocos tokens por turno. Ahora «Entrada» y «Total» incluyen la caché, con el desglose de entrada nueva, creación de caché y lectura de caché, y coinciden en el chat, el detalle del turno y Estadísticas. Verás cifras más altas que en la 1.0.36, también en turnos anteriores: cambia lo que se cuenta, no lo que has consumido.
- **El coste ya no desaparece con las tareas en segundo plano.** Cuando Claude Code seguía trabajando tras responder, por una tarea en segundo plano, el turno perdía su coste, sus pasos y su duración. Ahora se suman los dos tramos. Un turno que detienes a medias conserva también los tokens de salida que realmente generó.
- **Encolar, Redirigir y Detener en un solo control.** Mientras el agente trabaja, «Detener» está siempre a la vista. Al escribir aparece a su lado un único botón con la acción elegida y una flecha para cambiarla: «Encolar» espera a que termine el turno, «Redirigir» lo detiene y envía tu mensaje, y «Enviar ya» entra en un turno de Codex sin cortarlo. Duovra recuerda tu elección, y, si envías con Enter, Ctrl+Enter (⌘+Enter en macOS) hace la contraria.
- **Redirigir funciona como esperas.** Duovra comprueba que el mensaje se puede enviar antes de detener el turno, así que un envío rechazado ya no te deja sin respuesta. Después, la cola continúa en su orden en vez de quedarse en pausa. Al redirigir un encargo de la cola, se usa el agente, el modelo, los permisos y los adjuntos con los que lo encolaste. Con Antigravity CLI, que no confirma las interrupciones, «Redirigir» no está disponible y se indica el motivo: puedes encolar o detener.
- **Un Nexo nuevo e iconos más claros.** Nexo estrena silueta: un hexágono suave con dos nodos por orejas, que se enlazan cuando trabaja. En los tamaños pequeños, Aura, Flujo y Nexo pierden la boca y ganan ojos más grandes, separados y con brillo, para que se reconozcan de un vistazo.
- **Los Buddy, redibujados.** Ocho siluetas distintas, con volumen, brazos y pies, y una postura y una mirada propias para cada estado. La antena, las orejitas, el brote, el halo y la bufanda se ajustan a cada cuerpo en lugar de quedar superpuestos. Tus bots conservan la forma, el color y el accesorio que elegiste, con el dibujo nuevo.
- **Estadísticas de un vistazo.** Menos controles y menos texto: arriba eliges el ámbito, el periodo y la métrica, y el resto está en «Filtros». Las cifras clave dan paso a una gráfica principal, un mapa de actividad por día y hora, y clasificaciones con barras; el detalle aparece al pasar el cursor o con el teclado. «Combinado» se llama ahora «Todo» y el periodo «Hoy» se ha retirado: quedan 7 días, 30 días y todo.
- **Bots y Salas, más sencillos.** La lista tiene una sola acción principal, «Crear», y cada bot y cada sala su propio menú, también con clic derecho. El creador, las fichas y Ajustes → Bots muestran lo del día a día y pliegan en «Avanzado» los permisos, las carpetas, los respaldos y los límites, con un resumen que se lee sin abrirlo. En las salas, los archivos se agrupan por encargo y puedes pedir cambios a la propuesta de equipo antes de crearla. La configuración de tus bots no cambia.

### English

- **Claude Code input tokens, in full.** Claude Code reuses almost all of the context from cache, and Duovra only showed the new part as input: often just a few tokens per turn. “Input” and “Total” now include the cache, broken down into new input, cache creation and cache reads, and they match across the chat, the turn details and Statistics. You will see higher figures than in 1.0.36, for earlier turns too: what changes is what is counted, not what you have used.
- **Costs no longer vanish with background tasks.** When Claude Code kept working after replying because of a background task, the turn lost its cost, steps and duration. Both parts are now added together. A turn you stop halfway also keeps the output tokens it actually generated.
- **Queue, Redirect and Stop in a single control.** While the agent is working, “Stop” is always in view. As you type, a single button appears next to it with the chosen action and an arrow to change it: “Queue” waits for the turn to finish, “Redirect” stops it and sends your message, and “Send now” joins a Codex turn without stopping it. Duovra remembers your choice, and if you send with Enter, Ctrl+Enter (⌘+Enter on macOS) does the opposite.
- **Redirect works as you expect.** Duovra checks that the message can be sent before stopping the turn, so a rejected send no longer leaves you without a reply. The queue then continues in order instead of staying paused. Redirecting to a queued message uses the agent, model, permissions and attachments it was queued with. With Antigravity CLI, which does not confirm interruptions, “Redirect” is unavailable and the reason is shown: you can queue or stop.
- **A new Nexo and clearer icons.** Nexo gets a new silhouette: a soft hexagon with two nodes for ears, which link up while it works. At small sizes, Aura, Flujo and Nexo lose the mouth and gain larger, wider-set eyes with a highlight, so you can recognize them at a glance.
- **Buddies, redrawn.** Eight distinct silhouettes with volume, arms and feet, and a pose and gaze of their own for each status. The antenna, ears, sprout, halo and scarf fit each body instead of sitting on top of it. Your bots keep the shape, color and accessory you chose, with the new artwork.
- **Statistics at a glance.** Fewer controls and less text: at the top you choose the scope, period and metric, and everything else is under “Filters”. Key figures lead into a main chart, an activity map by day and hour, and rankings with bars; details appear on hover or with the keyboard. “Combined” is now called “All” and the “Today” period has been removed: 7 days, 30 days and all time remain.
- **Simpler Bots and Rooms.** The list has a single main action, “Create”, and each bot and room has its own menu, also available with a right-click. The creator, the panels and Settings → Bots show the everyday options and fold permissions, folders, backups and limits under “Advanced”, with a summary you can read without opening it. In rooms, files are grouped by request, and you can ask for changes to the proposed team before creating it. Your bots’ settings do not change.

## 1.0.36

**Teams with a Leader**

### Español

- **Equipos con Líder.** Una sala puede funcionar ahora como un equipo: le escribes al Líder, que reparte el trabajo entre los bots, revisa cada resultado, pide correcciones si hacen falta y te entrega el trabajo final. El Líder tiene su propia mascota Buddy, y puedes cambiarle el nombre, el aspecto y el modelo. Cada bot participa como especialista o como apoyo, y con «Sin sesgo» evalúa sin ver las opiniones anteriores. Tú pones el límite de delegaciones por encargo, de 2 a 20. También puedes crear el equipo conversando con el Líder, y mencionar a un @bot para hablar con él directamente.
- **Los flujos por pasos pasan a modo Equipo.** El modo Equipo sustituye a los flujos por pasos de la 1.0.35. Al abrir esta versión, las salas con flujo pasan a modo Equipo y conservan sus bots, su contexto y sus carpetas, pero los pasos no se convierten: describe el reparto en «Dinámica del equipo». Antes de cambiar nada, Duovra guarda una copia de la base de datos, `studio.pre-1.0.36.sqlite3.bak`, en su carpeta de datos.
- **Una carpeta común para cada encargo.** En cada encargo de equipo, los bots trabajan sobre la misma carpeta, así que cada uno parte de los archivos reales de los demás. Lo que entregan aparece en la pestaña Archivos de la sala.
- **Salas más limpias.** La conversación muestra el trabajo en vivo con menos elementos y una sola línea de progreso. La ficha de la sala se organiza en tres pestañas, Equipo, Ajustes y Archivos, y los cambios se guardan solos.
- **Errores corregidos.** Abrir un proyecto sin conversaciones o la lista de conversaciones archivadas ya no hace fallar la interfaz. Lo que escribes mientras se envía un mensaje o editas el SOUL de un bot se conserva. Los bots de una sala ya no se quedan en «Pensando…» si falla el guardado de un recuerdo, y un envío fallido no deja restos. Si algo no carga, Duovra lo dice y permite reintentar.
- **Guarda de seguridad reforzada en Bots.** La guarda protege más credenciales, entre ellas las de GitHub CLI y las de todas tus cuentas de Claude Code y Codex, y también las copias de la base de datos de Duovra. En «Su espacio» solo se aprueban sin preguntar los comandos cuyas opciones Duovra reconoce por completo. Sigue siendo una red frente a errores graves, no un entorno aislado.
- **Estadísticas con tokens.** Mide el uso por tokens (total, entrada, salida o caché) y filtra por modelo en todas las tarjetas, gráficas y tablas. «Bots» añade los encargos de equipo, las delegaciones y el desglose por bot, sala y modelo, y «Combinado» muestra el reparto entre Chat y Bots. Además se corrigen los turnos del Líder que no se contaban y los archivos contados dos veces.
- **Cuotas según tu plan.** Duovra muestra las ventanas de uso que informa cada proveedor, incluidas la de 30 días del plan gratuito de Codex y los límites propios de algunos modelos. Las tarifas para estimar costes se han revisado con la documentación oficial.
- **Mascotas rediseñadas que reflejan el estado.** Aura, Flujo, Nexo y los Buddy se han redibujado para que sus expresiones se distingan también en tamaño pequeño. En la barra lateral, la mascota de cada conversación indica si está pensando, trabajando, escribiendo, esperando tu permiso o si ha fallado.
- **Menos trabajo en segundo plano.** La barra lateral ya no se redibuja con cada fragmento de texto, las animaciones de Bots se pausan cuando Duovra no está en primer plano y la base de datos guarda menos información repetida de los planes.

### English

- **Teams with a Leader.** A room can now work as a team: you write to the Leader, who hands out the work among the bots, reviews each result, asks for corrections when needed and delivers the final work. The Leader has its own Buddy mascot, and you can change its name, look and model. Each bot takes part as a specialist or as support, and with “Unbiased” it evaluates without seeing earlier opinions. You set the dispatch limit per request, from 2 to 20. You can also create the team by chatting with the Leader, and mention a @bot to talk to it directly.
- **Step-by-step workflows become Team mode.** Team mode replaces the step-by-step workflows from 1.0.35. When you open this version, rooms with a workflow switch to Team mode and keep their bots, context and folders, but the steps are not converted: describe who does what in “Team dynamics”. Before changing anything, Duovra saves a copy of the database, `studio.pre-1.0.36.sqlite3.bak`, in its data folder.
- **A shared folder for each request.** In each team request, the bots work in the same folder, so each one starts from the others’ actual files. What they deliver appears in the room’s Files tab.
- **Cleaner rooms.** The conversation shows work live with fewer elements and a single progress line. The room panel is organized into three tabs, Team, Settings and Files, and changes save automatically.
- **Bugs fixed.** Opening a project with no conversations or the list of archived conversations no longer breaks the interface. What you type while a message is being sent or while editing a bot’s SOUL is kept. Bots in a room no longer get stuck on “Thinking…” if saving a memory fails, and a failed send leaves nothing behind. If something does not load, Duovra says so and lets you retry.
- **Stronger safety guard in Bots.** The guard protects more credentials, including those of GitHub CLI and of all your Claude Code and Codex accounts, as well as the copies of the Duovra database. In “Its space”, only commands whose options Duovra fully recognizes are approved without asking. It is still a safety net against serious mistakes, not an isolated environment.
- **Statistics with tokens.** Measure usage by tokens (total, input, output or cache) and filter by model across all cards, charts and tables. “Bots” adds team requests, delegations and a breakdown by bot, room and model, and “Combined” shows the split between Chat and Bots. It also fixes Leader turns that were not counted and files that were counted twice.
- **Quotas that match your plan.** Duovra shows the usage windows each provider reports, including the 30-day one on the free Codex plan and the limits specific to some models. The rates used to estimate costs have been checked against the official documentation.
- **Redesigned mascots that show status.** Aura, Flujo, Nexo and the Buddies have been redrawn so their expressions are clear at small sizes too. In the sidebar, each conversation’s mascot shows whether it is thinking, working, writing, waiting for your permission or has failed.
- **Less background work.** The sidebar no longer redraws with every fragment of text, Bots animations pause when Duovra is not in the foreground, and the database stores less repeated plan information.

## 1.0.35

**Room Workflows & Bot Settings**

### Español

- **Salas con flujo por pasos.** Una sala puede funcionar ahora como un departamento: además del modo libre, encadena hasta 10 pasos y cada mensaje los ejecuta en orden, del primer bot al último. En cada paso decides qué ve el bot: solo tu encargo, el paso anterior, los pasos que elijas o todo lo acumulado. Así un bot puede dar su opinión sin leer antes la de los demás. Si un bot te pregunta algo o necesita permiso, el flujo queda en pausa y sigue donde estaba cuando respondes, sin perder los pasos completados. «Detener flujo» lo corta en cualquier momento.
- **Contexto, carpetas y relevos de la sala.** Escribe el objetivo y las convenciones de la sala una sola vez y comparte con ella hasta 8 carpetas, de solo lectura o también de escritura. Llegan a todos los bots de la sala, y cada uno conserva sus permisos y la guarda de seguridad. Los relevos encadenados entre bots pasan a un máximo de 4, que puedes ajustar de 1 a 6; los ciclos siguen bloqueados.
- **Creador de bots completo.** Elige al crear el bot su proveedor, el modelo concreto, el esfuerzo de razonamiento y su nivel de autonomía, con una línea que explica qué puede hacer en cada uno. El creador se abre con los valores predeterminados que hayas fijado en Ajustes. El nivel «Preguntar» se llama ahora «Solo consultar».
- **Estadísticas de Bots.** Estadísticas incorpora el selector «Chat | Bots | Todo». «Bots» muestra turnos, tiempo de ejecución, archivos generados y actividad por bot, por modelo y por sala, flujo, delegación y rutina; el coste estimado aparece solo cuando hay datos de tokens. «Chat» sigue contando únicamente el Chat, y «Todo» suma ambos.
- **Nueva sección Ajustes → Bots.** Reúne los valores predeterminados al crear bots, el corte de cuota, la pausa de todas las rutinas programadas, el máximo de relevos y los avisos por tipo: encargos completados, permisos y preguntas pendientes, y errores. También muestra cuánto ocupan en tu equipo los archivos de los bots y abre su carpeta.
- **Mascotas más nítidas y conversación más limpia.** Las mascotas SVG se han redibujado, sin solapes ni texturas borrosas en ningún tamaño. El botón flotante «Último mensaje» ya solo aparece cuando te has alejado del final de la conversación.

### English

- **Rooms with step-by-step workflows.** A room can now work like a department: alongside free mode, you can chain up to 10 steps and each message runs them in order, from the first bot to the last. For each step you decide what the bot sees: only your request, the previous step, the steps you choose or everything so far. That way a bot can give its opinion without reading the others’ first. If a bot asks you something or needs permission, the workflow pauses and picks up where it was when you reply, without losing completed steps. “Stop workflow” ends it at any time.
- **Room context, folders and handoffs.** Write the room’s goal and conventions once and share up to 8 folders with it, read-only or with write access. They reach every bot in the room, and each one keeps its own permissions and the safety guard. Chained handoffs between bots now go up to 4, which you can set from 1 to 6; cycles are still blocked.
- **A complete bot creator.** When creating a bot, choose its provider, specific model, reasoning effort and autonomy level, with a line explaining what it can do at each one. The creator opens with the defaults you set in Settings. The “Ask” level is now called “Ask only”.
- **Bot statistics.** Statistics adds a “Chat | Bots | All” selector. “Bots” shows turns, run time, generated files and activity by bot, by model and by room, workflow, delegation and routine; the estimated cost appears only when token data exists. “Chat” still counts Chat alone, and “All” adds both together.
- **New Settings → Bots section.** It brings together the defaults for new bots, the quota cutoff, a pause for all scheduled routines, the maximum number of handoffs and notifications by type: completed tasks, pending permissions and questions, and errors. It also shows how much space bot files take up on your computer and opens their folder.
- **Sharper mascots and a cleaner conversation.** The SVG mascots have been redrawn, with no overlaps or blurry textures at any size. The floating “Latest message” button now appears only when you have scrolled away from the end of the conversation.

## 1.0.34

**Bots, Rooms & Routines**

### Español

- **Bots: compañeros con encargo propio.** Duovra estrena una sección aparte del Chat para crear bots que trabajan con Claude Code o Codex. Eliges su mascota, su nombre y su modelo en un lienzo, y al hablar con él aprende su papel y tu forma de trabajar: los guarda en su SOUL y en su memoria, y puedes revisarlos, corregirlos o desactivar que lo haga solo. Cada bot tiene su carpeta, sus modelos de respaldo y su conversación permanente, y cuenta lo que hace en lenguaje normal («Leyó 3 archivos del proyecto») en vez de mostrar comandos. Nada de los bots aparece en el historial, las búsquedas ni las estadísticas del Chat.
- **Tres niveles de autonomía y una guarda silenciosa.** «Preguntar» pide permiso para casi todo lo que escribe o ejecuta, «Su espacio» trabaja con fluidez dentro de sus carpetas y «Autónomo» actúa con libertad, sin tarjetas de permiso. En «Autónomo», Claude Code y Codex consultan a Duovra antes de actuar: acepta al instante el trabajo normal y bloquea, con un aviso en el hilo, el borrado masivo, el formateo de discos, el acceso a claves y credenciales y las shells interactivas. Si desactivas «Ejecutar comandos», se rechazan todos. La guarda revisa el texto de cada comando, no lo que hace por dentro un script: es una red frente a errores graves, no un entorno aislado.
- **Rutinas y archivos a la vista.** Pide a un bot una rutina diaria, de lunes a viernes, cada cierto tiempo o al cambiar una carpeta: la propone en el chat y solo se activa si la confirmas. Duovra comprueba en tu equipo si hay algo que hacer antes de llamar al modelo, y las rutinas funcionan mientras la aplicación está abierta. Los archivos que entrega el bot aparecen como tarjetas en la conversación y se previsualizan sin salir de ella: Markdown, tablas CSV, código y HTML aislado.
- **Salas y delegación entre bots.** Reúne de 2 a 5 bots en una sala y dirígete a uno con @nombre o a todos con @todos. Un bot puede proponer pasar una parte del trabajo a otro compañero, con copias de los archivos que necesita, y tú lo confirmas con un clic o dejas que sea automático. Los permisos y las preguntas se responden dentro de la sala, y cada bot conserva sus propios permisos.
- **Tablas más legibles.** Las tablas Markdown, también en el Chat, usan una superficie grafito neutra, con más aire entre celdas y columnas que ya no parten las palabras. Si una tabla no cabe, se desplaza en horizontal.
- **Copias de seguridad y traducción.** Ajustes → Copias de seguridad aclara que la copia incluye los bots con su configuración, su SOUL y su memoria, pero no los archivos de sus carpetas: cópialos aparte si los necesitas. Toda la sección de Bots, incluidos sus errores y avisos, está en español e inglés.

### English

- **Bots: teammates with their own job.** Duovra introduces a section separate from Chat for creating bots that work with Claude Code or Codex. You choose the mascot, name and model on a canvas, and as you talk the bot learns its role and how you like to work: it keeps them in its SOUL and memory, and you can review them, correct them or turn off automatic updates. Each bot has its own folder, fallback models and permanent conversation, and tells you what it does in plain language (“Read 3 project files”) instead of showing commands. Nothing from bots appears in Chat history, search or statistics.
- **Three autonomy levels and a silent guard.** “Ask” requests permission for almost everything it writes or runs, “Its space” works fluidly inside its folders, and “Autonomous” acts freely, with no permission cards. In “Autonomous”, Claude Code and Codex check with Duovra before acting: it instantly accepts normal work and blocks mass deletion, disk formatting, access to keys and credentials, and interactive shells, with a notice in the thread. If you turn off “Run commands”, all of them are rejected. The guard reviews the text of each command, not what a script does internally: it is a safety net against serious mistakes, not an isolated environment.
- **Routines and files at hand.** Ask a bot for a routine that runs daily, Monday to Friday, at intervals or when a folder changes: it proposes it in the chat and it only starts if you confirm. Duovra checks on your computer whether there is anything to do before calling the model, and routines run while the app is open. Files the bot delivers appear as cards in the conversation and can be previewed right there: Markdown, CSV tables, code and isolated HTML.
- **Rooms and delegation between bots.** Bring 2 to 5 bots together in a room and address one with @name or all of them with @todos. A bot can propose handing part of the work to a teammate, with copies of the files it needs, and you confirm with one click or let it happen automatically. Permissions and questions are answered inside the room, and each bot keeps its own permissions.
- **More readable tables.** Markdown tables, in Chat as well, use a neutral graphite surface with more room between cells and columns that no longer split words. If a table does not fit, it scrolls horizontally.
- **Backups and translation.** Settings → Backups now explains that a backup includes your bots with their settings, SOUL and memory, but not the files in their folders: copy those separately if you need them. The whole Bots section, including its errors and notices, is available in Spanish and English.

## 1.0.33

**Privacy & Telemetry**

### Español

- **Te volvemos a preguntar por las estadísticas.** La política de privacidad pasa a la versión 2.4. Si habías aceptado compartir estadísticas, verás un aviso con lo que cambia y tendrás que decidir de nuevo: hasta entonces no se recopila ni se envía nada, y lo que quedaba pendiente en tu equipo se borra sin enviarse. Si las habías rechazado, tu decisión se conserva y no te volvemos a preguntar. Rechazar no limita ninguna función y puedes cambiar de opinión en Ajustes → Privacidad, datos y sistema → Estadísticas de uso.
- **Qué cambia en las estadísticas, si las aceptas.** Se añaden contadores diarios de primeros pasos, antigüedad por tramos, resultado y duración de los turnos por proveedor, CLIs instaladas, uso de más funciones, códigos de error de una lista cerrada, actualizador, plataforma y canal. Además de los días terminados, se envía el total parcial del día en curso, como máximo cada tres horas. El panel privado del proyecto muestra ahora cifras exactas, aunque procedan de muy pocas instalaciones. Los envíos siguen sin llevar identificadores de usuario ni de equipo, prompts, respuestas, código, rutas ni nombres de proyecto. Detalle completo en https://duovra.dev/privacidad.
- **Desactiva la comprobación de versiones de las CLIs.** La 1.0.32 empezó a consultar npm y GitHub para avisarte de versiones nuevas de Claude Code, Codex y Antigravity CLI, sin un ajuste para evitarlo. Ahora puedes desactivarlo en Ajustes → Privacidad, datos y sistema → Actualizaciones → «Comprobar versiones de las CLIs». Sigue activado de forma predeterminada; al desactivarlo, Duovra deja de hacer esas consultas.

### English

- **We ask you again about statistics.** The privacy policy moves to version 2.4. If you had agreed to share statistics, you will see a notice explaining what changes and will have to decide again: until then nothing is collected or sent, and anything still pending on your computer is deleted without being sent. If you had declined, your decision is kept and we do not ask again. Declining does not limit any feature, and you can change your mind in Settings → Privacy, data and system → Usage statistics.
- **What changes in statistics, if you accept them.** Daily counters are added for first steps, age ranges, turn results and duration per provider, installed CLIs, use of more features, error codes from a closed list, the updater, platform and channel. Besides finished days, the partial total for the current day is sent, at most every three hours. The project's private dashboard now shows exact figures, even when they come from very few installations. Uploads still carry no user or device identifiers, prompts, responses, code, paths or project names. Full details at https://duovra.dev/en/privacy.
- **Turn off the CLI version check.** Version 1.0.32 started querying npm and GitHub to let you know about new versions of Claude Code, Codex and Antigravity CLI, with no setting to avoid it. You can now turn it off in Settings → Privacy, data and system → Updates → “Check CLI versions”. It stays on by default; once turned off, Duovra stops making those requests.

## 1.0.32

**Handoff, CLI Updates & Permissions**

### Español

- **Relevo sin duplicados.** Al relevar una tarea a otro agente, el contexto preparado aparece una sola vez en el compositor de la sesión nueva, y un doble clic ya no crea dos sesiones de relevo.
- **Versiones y actualización de las CLIs.** El diagnóstico de CLIs comprueba en segundo plano si hay una versión más reciente de Claude Code, Codex y Antigravity CLI y permite actualizarlas desde Duovra, una a una o todas a la vez. La actualización respeta cómo se instaló cada CLI (npm, Homebrew, WinGet o instalador nativo) para no duplicar binarios en el PATH, nunca interrumpe una ejecución activa del mismo agente y, si falla, ofrece el comando manual para copiarlo. Sin red, la comprobación se omite en silencio.
- **Menú de permisos nativo restaurado.** El menú de permisos del compositor vuelve a mostrar directamente las opciones nativas de cada proveedor: los modos de Claude Code, el sandbox y la aprobación de Codex por separado y los perfiles de Antigravity CLI, con confirmación en las opciones que reducen protecciones. En Antigravity se indica que lo que el perfil no permite se deniega y aparece en el chat.

### English

- **Handoff without duplicates.** When you hand off a task to another agent, the prepared context now appears only once in the new session's composer, and a double click no longer creates two handoff sessions.
- **CLI version check and updater.** The CLI diagnostics view checks in the background whether a newer version of Claude Code, Codex or Antigravity CLI is available and lets you update them from Duovra, one at a time or all at once. Updates respect how each CLI was installed (npm, Homebrew, WinGet or native installer) so no duplicate binaries end up on PATH, never interrupt an active run of the same agent, and offer the manual command to copy if they fail. Without a network connection the check is skipped silently.
- **Native permissions menu restored.** The composer's permissions menu once again shows each provider's native options directly: Claude Code modes, Codex sandbox and approval as separate settings, and Antigravity CLI profiles, with confirmation for options that lower protections. For Antigravity, the menu explains that anything the profile does not allow is denied and shown in the chat.

## 1.0.31

**Steer, Queue & Handoff**

### Español

- **Diffs reales en Antigravity.** Las ediciones de Antigravity CLI (`agy`) aparecen ya en Cambios: se reconocen sus herramientas nativas de escritura, edición y borrado de archivos, y el diff del worktree se refresca al terminar el turno y tras cada escritura, edición o comando, incluidos los archivos nuevos sin seguimiento. Las lecturas y los fragmentos de texto no provocan refrescos.
- **Redirigir en vivo y cola editable.** Con un turno en marcha, Enter redirige: interrumpe limpiamente el turno activo y envía tu mensaje en el acto; Ctrl+Enter lo deja en cola para cuando termine. La cola es más compacta: cada encargo se ve en una línea, se puede reordenar, devolver al compositor o redirigir ya. Si un mensaje no se puede redirigir, vuelve al compositor sin perderse. Con el campo vacío, Flecha arriba recupera el último mensaje enviado, y las imágenes pegadas del portapapeles se adjuntan sin duplicarse.
- **Relevo entre agentes y permisos unificados.** Puedes relevar una tarea a otro agente en el mismo worktree: Duovra le entrega un contexto estructurado con el objetivo, la última indicación, los archivos modificados, el estado reciente y lo que quedó pendiente, incluidos turnos interrumpidos o fallidos. Los permisos de sesión se reducen a tres modos coherentes en Claude, Codex y Antigravity: Preguntar siempre, Auto-editar y Solo lectura. Un nuevo diagnóstico muestra qué CLIs están instaladas, permite reescanear y no bloquea si solo tienes una.
- **Streaming y contexto más fiables.** El porcentaje de contexto usa solo la última petición individual, así que ya no supera el 100 % por acumulación en turnos de varios pasos; las lecturas de caché salen del contador de entrada visible y se detallan en el tooltip. Claude Haiku 5.5 se reconoce con su ventana de 1M y el límite dinámico que informa la CLI tiene siempre prioridad. Los fragmentos se agrupan por fotograma y se vacían al cerrar el turno sin perder el último; el texto y las tarjetas de herramientas se reconcilian por ID estable sin duplicados ni saltos, y los bloques de código y tablas a medio llegar se muestran estables durante el streaming.

### English

- **Real diffs in Antigravity.** Antigravity CLI (`agy`) edits now show up in Changes: its native write, edit and delete tools are recognised, and the worktree diff refreshes when the turn ends and after every write, edit or command, including new untracked files. Reads and text deltas do not trigger refreshes.
- **Live steer and editable queue.** While a turn is running, Enter steers: it cleanly interrupts the active turn and sends your message right away; Ctrl+Enter queues it for when the turn finishes. The queue is more compact: each item fits on one line and can be reordered, sent back to the composer or steered now. If a message cannot be steered, it returns to the composer instead of being lost. With an empty field, Arrow Up recalls the last sent message, and images pasted from the clipboard are attached without duplicates.
- **Agent handoff and unified permissions.** You can hand off a task to another agent in the same worktree: Duovra gives it a structured context with the goal, the latest instruction, modified files, recent status and pending work, including interrupted or failed turns. Session permissions are now three consistent modes across Claude, Codex and Antigravity: Always ask, Auto-edit and Read-only. A new diagnostics view shows which CLIs are installed, lets you rescan and does not block if you only have one.
- **More reliable streaming and context.** The context percentage uses only the last individual request, so it no longer exceeds 100 % through accumulation in multi-step turns; cache reads are left out of the visible input counter and detailed in the tooltip. Claude Haiku 5.5 is recognised with its 1M window, and the dynamic limit reported by the CLI always takes priority. Deltas are batched per frame and flushed when the turn closes without losing the last one; text and tool cards are reconciled by stable ID with no duplicates or jumps, and partially received code blocks and tables stay stable while streaming.

## 1.0.30

**Context, Permissions & Performance**

### Español

- **Medición precisa del contexto en Claude y Google.** El medidor de contexto sigue las épocas de compactación: solo baja tras una compactación real del proveedor dentro del turno, y en Claude el nuevo tamaño se aplica al instante. En Google se lee `usageMetadata` en camelCase, la caché y el razonamiento se cuentan sin duplicarse y la ocupación se calcula por paso en los turnos de varias llamadas; cuando el proveedor solo da el total del turno, la cifra se marca como cota inferior (≥). Los avisos llegan en tiempo real al cruzar el 80 % y el 90 % y se rearman tras compactar. En Google, que no tiene compactación integrada, ya no se ofrece un botón que siempre fallaba: el aviso propone continuar en una conversación nueva.
- **Aprobaciones de permisos en Google.** Antes, cuando la CLI de Google denegaba una operación sin preguntar, el turno terminaba como completado en silencio. Ahora las operaciones bloqueadas (escritura, comandos, MCP, URL y archivos fuera del proyecto) se clasifican y abren en la app la misma tarjeta de permiso que el resto de agentes: una vez, en esta sesión o rechazar. Al aprobar, la conversación se reanuda con ese permiso. Un vigilante corta a los 12 s las esperas de aprobación que no avanzan, y lo que bloquea la propia CLI se explica siempre con un aviso accionable, en español e inglés.
- **Auditoría de estabilidad.** Los bloques internos como `<system>` o `<context>` ya no se cuelan en el título automático de la conversación cuando van después de una etiqueta con un nombre parecido. La compilación de Rust queda sin avisos en los perfiles de compilación y de pruebas, sin cambios de comportamiento.
- **Más rápida con respuestas largas.** Estadísticas, Proyectos, Novedades, la paleta de comandos, los diálogos de worktrees y las vistas Archivos y Cambios del Workbench se cargan al abrirlos: el JavaScript inicial baja un 11 %. Durante el streaming, los fragmentos pendientes se agrupan por ejecución y fotograma, y el Markdown se pinta por bloques: solo se vuelve a analizar el bloque final mientras llega el texto. En una respuesta de prueba de 15,8 kB, el tiempo total de render pasa de 1442 ms a 122 ms.

### English

- **Accurate context measurement in Claude and Google.** The context meter follows compaction epochs: it only drops after a real provider compaction within the turn, and in Claude the new size is applied right away. In Google, camelCase `usageMetadata` is read, cache and reasoning tokens are counted without double counting, and usage is measured per step in multi-call turns; when the provider only reports the turn total, the figure is marked as a lower bound (≥). Alerts arrive in real time when crossing 80 % and 90 % and re-arm after compacting. In Google, which has no built-in compaction, a button that always failed is no longer offered: the alert suggests continuing in a new conversation.
- **Permission approvals in Google.** Previously, when the Google CLI denied an operation without asking, the turn silently ended as completed. Now blocked operations (writes, commands, MCP, URLs and files outside the project) are classified and open the same in-app permission card as the other agents: once, for this session, or deny. When approved, the conversation resumes with that permission. A watchdog cuts approval waits that make no progress after 12 s, and anything the CLI itself blocks is always explained with an actionable notice, in Spanish and English.
- **Stability audit.** Internal blocks such as `<system>` or `<context>` no longer leak into the automatic conversation title when they follow a tag with a similar name. The Rust build is now free of warnings in the build and test profiles, with no behaviour changes.
- **Faster with long responses.** Statistics, Projects, What’s New, the command palette, the worktree dialogs and the Workbench Files and Changes views load when opened: initial JavaScript drops by 11 %. While streaming, pending deltas are grouped per run and per frame, and Markdown is rendered in blocks: only the last block is re-parsed as text arrives. On a 15.8 kB test response, total render time goes from 1442 ms to 122 ms.

## 1.0.29

**UI Polish**

### Español

- **Sin tooltips al pasar el ratón.** Se retiran los globos flotantes que aparecían al pasar el ratón por botones, iconos, pestañas y filas de archivos. Tapaban o cortaban el contenido cercano. Los controles sin texto visible conservan su nombre para lectores de pantalla.
- **Estado de Git más compacto.** En Workbench › Cambios, la cabecera ocupa dos filas: la rama con el ámbito a la derecha y, debajo, el origen del cambio. Desaparecen las tarjetas de contadores, porque cada lista ya muestra su número. La barra de commit tiene una línea con Commit…, Push y Crear PR (si GitHub CLI está instalado); el mensaje se despliega al preparar archivos o al pulsar Commit…. Las rutas largas se recortan al final, sin cortar el nombre de las carpetas.
- **Archivos del turno en una línea.** En la pestaña Actividad, cada archivo modificado del turno ocupa una sola línea aunque su nombre sea largo: se recorta con puntos suspensivos y no se solapa con la fila siguiente. La etiqueta «Estadísticas parciales» pasa a una insignia compacta («Parcial») que no ocupa media fila.

### English

- **No tooltips on hover.** The floating bubbles that appeared when hovering over buttons, icons, tabs and file rows are removed. They covered or clipped nearby content. Controls without visible text keep their name for screen readers.
- **More compact Git status.** In Workbench › Changes, the header takes two rows: the branch with the scope on the right and, underneath, the source of the changes. The counter cards are gone, since each list already shows its number. The commit bar fits on one line with Commit…, Push and Create PR (if GitHub CLI is installed); the message field expands when files are staged or when you press Commit…. Long paths are trimmed at the end, without cutting folder names.
- **Turn files on one line.** In the Activity tab, each file changed in the turn takes a single line even when its name is long: it is trimmed with an ellipsis and no longer overlaps the next row. The “Partial statistics” label becomes a compact badge (“Partial”) that no longer takes half a row.

## 1.0.28

**Review**

### Español

- **Revisa la rama completa.** En Workbench › Cambios, el nuevo selector «Cambios locales · Rama · Commits» muestra todo lo que aporta la rama frente a su base (git diff <base>...HEAD), sin lo que la base avanzó por su lado, y la lista de commits propios con el diff de cada uno. La base es la misma que usa la integración de worktrees: la rama del directorio principal o, si no la hay, la rama por defecto del remoto o main/master.
- **Comentarios en líneas del diff.** Haz clic en el número de una línea del visor de diff para comentarla, o usa Mayús + clic para elegir un rango, en vista unificada o dividida. El comentario se añade al borrador del compositor como ruta:línea (o ruta:inicio-fin) con el fragmento citado y nunca se envía solo, así que puedes reunir varios antes de lanzar el turno.
- **Commit, push y PR desde Cambios.** Confirma los archivos preparados con un mensaje sin salir de Duovra; si estás en la rama por defecto (main, master o la de origin/HEAD), Duovra te avisa y pide confirmación antes de hacer el commit. El push siempre pide confirmación, usa el upstream de la rama (o publica en origin) y nunca se fuerza. Si tienes GitHub CLI (gh) instalado, «Crear PR» abre el formulario del pull request en el navegador; sin gh, el botón no aparece.
- **Revisar con el otro agente.** Desde el menú de un worktree o la vista Rama, una acción prepara en el borrador una revisión de código del diff de la rama dirigida al otro proveedor (Claude ↔ Codex), con el comando exacto del diff y la lista de archivos, y selecciona ese agente en el compositor. No envía nada ni encadena turnos entre agentes: tú revisas el borrador y decides.
- **Contador de atención en el icono.** El icono de Duovra muestra cuántas conversaciones te esperan: aprobaciones, planes o preguntas pendientes y colas en pausa. En macOS aparece en el Dock y en Linux en los lanzadores compatibles; en Windows, como un pequeño indicador sobre el icono de la barra de tareas. En los escritorios que no lo admiten simplemente no se muestra.
- **Iconos de cuota sin tooltip.** Al pasar el ratón por los iconos circulares de cuota de Claude, Codex y Google ya no aparece un tooltip flotante que tapaba o cortaba la tarjeta detallada. Un clic sigue abriendo y cerrando la tarjeta completa, y los lectores de pantalla conservan toda la información.

### English

- **Review the whole branch.** In Workbench › Changes, the new “Local changes · Branch · Commits” selector shows everything the branch adds against its base (git diff <base>...HEAD), without what the base moved on its own, plus the list of the branch’s own commits with the diff of each one. The base is the same one worktree integration uses: the main directory’s branch or, if there is none, the remote’s default branch or main/master.
- **Comments on diff lines.** Click a line number in the diff viewer to comment on it, or Shift + click to pick a range, in unified or split view. The comment is added to the composer draft as path:line (or path:start-end) with the quoted snippet and is never sent on its own, so you can gather several before starting the turn.
- **Commit, push and PR from Changes.** Commit the staged files with a message without leaving Duovra; if you are on the default branch (main, master or the one origin/HEAD points to), Duovra warns you and asks for confirmation before committing. Pushing always asks for confirmation, uses the branch’s upstream (or publishes to origin) and is never forced. If GitHub CLI (gh) is installed, “Create PR” opens the pull request form in the browser; without gh, the button does not appear.
- **Review with the other agent.** From a worktree’s menu or the Branch view, one action prepares a code review of the branch diff in the draft, addressed to the other provider (Claude ↔ Codex), with the exact diff command and the list of files, and selects that agent in the composer. It sends nothing and never chains turns between agents: you review the draft and decide.
- **Attention count on the app icon.** Duovra’s icon shows how many conversations are waiting for you: pending approvals, plans or questions and paused queues. On macOS it appears on the Dock and on Linux in compatible launchers; on Windows, as a small badge over the taskbar icon. Desktops that do not support it simply do not show it.
- **Quota icons without a tooltip.** Hovering over the round quota icons for Claude, Codex and Google no longer shows a floating tooltip that covered or clipped the detailed card. A click still opens and closes the full card, and screen readers keep all the information.

## 1.0.27

**Ready Worktrees**

### Español

- **Worktrees listos para trabajar.** Al crear un worktree, Duovra puede copiar los archivos ignorados por Git que necesitas, como los .env* (por defecto) o los que indiques con patrones o en un archivo .worktreeinclude, y ejecutar después un comando de setup. Al eliminarlo puede ejecutar antes un comando de teardown; si falla, no se borra nada. La copia nunca sigue enlaces ni sale del proyecto y conserva los permisos de cada archivo. Se configura por proyecto al crear el worktree y se guarda en Duovra, no en el repositorio.
- **Limpieza que reconoce squash y rebase.** Al limpiar o eliminar worktrees, Duovra detecta las ramas cuyos cambios ya están en la rama principal aunque se integraran con una fusión squash o un rebase, y permite borrar la carpeta y la rama con seguridad.
- **Un puerto propio por worktree.** Cada espacio de trabajo recibe un puerto estable entre 20000 y 29999. Live Preview y los scripts de setup y teardown lo reciben como DUOVRA_PORT y PORT, así que varios worktrees pueden tener su servidor en marcha a la vez sin chocar. Si otro espacio ya lo está usando, Duovra elige otro libre.
- **Pegados largos como adjunto.** Al pegar un texto de 32 KiB o más en el compositor, Duovra lo adjunta como un archivo .txt limpio en lugar de llenar el mensaje. Si prefieres pegarlo en línea, usa Ctrl+Shift+V (⌘+Shift+V en macOS).
- **Atajos para la cola.** Alt+↑ (⌥+↑ en macOS) recupera el último mensaje en cola para editarlo en el compositor. Ctrl+Shift+Enter (⌘+Shift+Enter en macOS) adelanta el mensaje más antiguo y lo envía ya al turno activo de Codex que admita intervenir; nunca cambia el agente que elegiste al encolarlo.
- **Snippets por proyecto y con variables.** Los snippets pueden ser globales o solo de un proyecto, y en Ajustes puedes filtrarlos por ámbito. Al insertarlos se sustituyen {branch} por la rama actual, {file} por el archivo abierto o el último mencionado, {selection} por el texto seleccionado y {clipboard} por el portapapeles.

### English

- **Worktrees ready to work.** When you create a worktree, Duovra can copy the Git-ignored files you need, such as .env* files (by default) or the ones you list with patterns or in a .worktreeinclude file, and then run a setup command. When you delete it, it can run a teardown command first; if that fails, nothing is deleted. Copying never follows links or leaves the project and keeps each file’s permissions. It is set per project when you create the worktree and stored in Duovra, not in the repository.
- **Cleanup that recognizes squash and rebase.** When you clean up or delete worktrees, Duovra detects branches whose changes are already in the main branch even if they were integrated with a squash merge or a rebase, and lets you delete the folder and the branch safely.
- **A port of its own for each worktree.** Each workspace gets a stable port between 20000 and 29999. Live Preview and the setup and teardown scripts receive it as DUOVRA_PORT and PORT, so several worktrees can run their servers at the same time without clashing. If another workspace is already using it, Duovra picks a free one.
- **Long pastes as attachments.** When you paste 32 KiB of text or more into the composer, Duovra attaches it as a clean .txt file instead of filling the message. If you would rather paste it inline, use Ctrl+Shift+V (⌘+Shift+V on macOS).
- **Queue shortcuts.** Alt+↑ (⌥+↑ on macOS) takes the last queued message back into the composer for editing. Ctrl+Shift+Enter (⌘+Shift+Enter on macOS) sends the oldest queued message right away into an active Codex turn that accepts steering; it never changes the agent you chose when queuing it.
- **Per-project snippets with variables.** Snippets can be global or limited to one project, and you can filter them by scope in Settings. When inserted, {branch} becomes the current branch, {file} the open or last mentioned file, {selection} the selected text and {clipboard} the clipboard contents.

## 1.0.26

**Flow**

### Español

- **Salto rápido desde la paleta de comandos.** Al abrir la paleta, sin escribir nada, aparecen tus conversaciones recientes. También puedes saltar a cualquier worktree del proyecto y buscarlo por el nombre de su rama.
- **Snippets en el compositor.** Crea plantillas propias en Ajustes → Agentes y sesiones → Snippets e insértalas escribiendo /disparador, también a mitad del texto. Usa $CURSOR para indicar dónde queda el cursor. Los snippets solo insertan texto: nunca envían nada.
- **Aviso antes de llenar el contexto.** Cuando la ventana de contexto de un agente llega al 80 % o más, el compositor lo indica y te permite compactarla en un clic con el mecanismo nativo del agente, que consume uso de tu cuenta.
- **Aviso sonoro opcional.** Si lo activas en Ajustes → Agentes y sesiones → Avisos de tareas, Duovra emite un tono breve cuando un agente termina o pide tu autorización mientras la app está en segundo plano. Está desactivado por defecto y no usa archivos de audio.
- **Limpieza de worktrees.** Revisa de una vez los worktrees del proyecto y elimina los que están limpios o ya fusionados, con doble confirmación. Los que tienen cambios, archivos sin seguimiento o turnos activos se conservan, y las conversaciones mantienen su historial.
- **macOS y Linux, más seguros.** El acceso a archivos del proyecto en macOS y Linux aplica las mismas protecciones que en Windows frente a enlaces simbólicos y enlaces duros que apuntan fuera de la carpeta, y el espacio libre de los worktrees se mide también en estos sistemas. La memoria RAM y la CPU solo se miden en Windows; en macOS y Linux, Ajustes indica que no están disponibles y no se recogen ni se envían.

### English

- **Quick jumps from the command palette.** When you open the palette, your recent conversations appear before you type anything. You can also jump to any worktree in the project and find it by its branch name.
- **Snippets in the composer.** Create your own templates in Settings → Agents and sessions → Snippets and insert them by typing /trigger, even in the middle of your text. Use $CURSOR to mark where the cursor should land. Snippets only insert text and never send anything.
- **A heads-up before the context fills up.** When an agent’s context window reaches 80% or more, the composer shows it and lets you compact it in one click with the agent’s native mechanism, which uses your account’s usage.
- **Optional sound alert.** If you turn it on in Settings → Agents and sessions → Task notifications, Duovra plays a short tone when an agent finishes or asks for your approval while the app is in the background. It is off by default and uses no audio files.
- **Worktree cleanup.** Review the project’s worktrees at once and delete the clean or already merged ones, with a double confirmation. Worktrees with changes, untracked files or active turns are kept, and conversations keep their history.
- **Safer on macOS and Linux.** File access in the project on macOS and Linux applies the same protections as on Windows against symbolic and hard links pointing outside the folder, and worktree free space is now measured on these systems too. RAM and CPU are only measured on Windows; on macOS and Linux, Settings shows them as unavailable and they are not collected or sent.

## 1.0.25

**Three systems**

### Español

- **Duovra para macOS y Linux.** Además de Windows, cada versión se publica para macOS (una sola app universal para Apple Silicon e Intel, en DMG) y Linux x64 (AppImage y paquete .deb). La app de macOS no lleva certificado de Apple: la primera vez que la abras, autorízala en Ajustes del Sistema → Privacidad y seguridad.
- **Un solo canal de actualización firmado.** Windows, macOS y Linux comparten el mismo canal de GitHub Releases y cada paquete se verifica con la firma de Duovra antes de instalarse. En Linux, la actualización automática funciona con la AppImage; el paquete .deb se actualiza instalando el de la nueva versión.
- **Atajos con ⌘ en macOS.** En macOS, los atajos, el envío de mensajes y la edición usan ⌘ en lugar de Ctrl, y Ajustes los muestra con sus símbolos. Tus atajos personalizados se conservan. La ventana usa los botones nativos de macOS y ⌘Q pide la misma confirmación que cerrar con un turno en curso.
- **Agentes y procesos en macOS y Linux.** Duovra encuentra Claude Code, Codex, Node y Git con el PATH de tu shell de inicio de sesión (Homebrew, nvm, ~/.local/bin…). Al cancelar un turno o cerrar la app se detienen también los procesos que lanzó el agente, y el inicio de sesión de Claude se abre en una terminal.
- **Live Preview en los tres sistemas.** La vista previa y el servidor de desarrollo funcionan en Windows, macOS y Linux. La consola, la red, el inspector y las capturas dependen de WebView2 y, por ahora, solo están en Windows.
- **Pegar imágenes con texto.** Al pegar una imagen que viene acompañada de texto, se adjunta la imagen y el texto se pega también, salvo que solo sea el nombre del archivo.

### English

- **Duovra for macOS and Linux.** Besides Windows, every version is published for macOS (a single universal app for Apple Silicon and Intel, as a DMG) and Linux x64 (AppImage and .deb package). The macOS app has no Apple certificate: the first time you open it, allow it in System Settings → Privacy & Security.
- **One signed update channel.** Windows, macOS and Linux share the same GitHub Releases channel, and every package is verified with Duovra’s signature before it is installed. On Linux, automatic updates work with the AppImage; the .deb package is updated by installing the new version’s package.
- **⌘ shortcuts on macOS.** On macOS, shortcuts, sending and editing use ⌘ instead of Ctrl, and Settings shows them with their symbols. Your custom shortcuts are kept. The window uses the native macOS buttons, and ⌘Q asks for the same confirmation as closing while a turn is running.
- **Agents and processes on macOS and Linux.** Duovra finds Claude Code, Codex, Node and Git with your login shell’s PATH (Homebrew, nvm, ~/.local/bin…). Cancelling a turn or closing the app also stops the processes the agent started, and Claude sign-in opens in a terminal.
- **Live Preview on all three systems.** The preview and the development server work on Windows, macOS and Linux. Console, network, inspector and captures depend on WebView2 and, for now, are available only on Windows.
- **Pasting images with text.** When you paste an image that comes with text, the image is attached and the text is pasted too, unless it is just the file name.

## 1.0.24

**Precision**

### Español

- **Diffs completos y sin saltos.** El resumen de archivos modificados aparece al terminar el turno, no mientras el agente trabaja. Los cambios de Claude Code se muestran con el diff que aplicó de verdad, también en archivos fuera del repositorio Git o recién creados, y los archivos creados o eliminados por Codex muestran su contenido completo. Si un archivo no tiene diff de texto, su fila queda discreta y sin un botón que no abre nada.
- **Contexto real de la conversación.** Claude Opus y Sonnet 4.6 o posteriores muestran desde el principio su ventana de 1M (si la sesión informa otra, manda la real). El medidor suma entrada, caché y salida de cada paso, y los subagentes ya no alteran la ocupación de la conversación principal.
- **Cuota de Google más estable.** La cuota de Antigravity se lee con `agy usage --json` (con alternativa para versiones anteriores), nunca con dos consultas a la vez y sin interrumpir un turno de Google en curso. Si el servicio falla de forma pasajera, se conserva la última lectura válida y se reintenta con esperas crecientes; el botón de actualizar sigue consultando al momento.
- **Historial de Live Preview por conversación.** Atrás, adelante, el autocompletado de la barra de direcciones y la última dirección abierta son propios de cada conversación: lo que visitas desde un chat no aparece en otro.
- **Tarifas de Gemini actualizadas.** Estadísticas usa las tarifas de Gemini 4 (Neon, Carbon, Argon, Hydrogen) y Gemini 3.x Flash y Flash-Lite. Orchestrator se valora con su modelo concreto cuando se conoce y, si no, con una tarifa híbrida estimada marcada con «≈».
- **Correcciones de interfaz.** La mascota y su bocadillo vuelven a su sitio al regresar de Estadísticas a una conversación, y las descripciones emergentes flotan junto a su botón sin quitar espacio a Live Preview.

### English

- **Complete diffs without jumps.** The summary of modified files appears when the turn finishes, not while the agent is working. Claude Code changes show the diff it actually applied, including files outside the Git repository or newly created ones, and files created or deleted by Codex show their full content. When a file has no text diff, its row stays quiet and has no button that opens nothing.
- **Real conversation context.** Claude Opus and Sonnet 4.6 or later show their 1M window from the start (if the session reports a different one, the real value wins). The meter adds input, cache and output for each step, and subagents no longer change the main conversation’s usage.
- **More reliable Google quota.** The Antigravity quota is read with `agy usage --json` (with a fallback for older versions), never with two queries at once and without interrupting a running Google turn. If the service fails temporarily, the last valid reading is kept and retried with increasing waits; the refresh button still checks right away.
- **Live Preview history per conversation.** Back, forward, address bar suggestions and the last opened address belong to each conversation: what you visit from one chat does not appear in another.
- **Updated Gemini rates.** Statistics uses the rates for Gemini 4 (Neon, Carbon, Argon, Hydrogen) and Gemini 3.x Flash and Flash-Lite. Orchestrator is valued with its specific model when known and otherwise with an estimated hybrid rate marked with “≈”.
- **Interface fixes.** The mascot and its speech bubble return to their place when you go back from Statistics to a conversation, and tooltips float next to their button without taking space from Live Preview.

## 1.0.23

**Flow**

### Español

- **Editar y reenviar.** Edita uno de tus mensajes en su sitio y reenvíalo: Duovra descarta ese mensaje y lo que vino después, y el agente continúa desde ese punto.
- **Arrastrar y pegar en el chat.** Suelta archivos sobre la conversación: las imágenes y los documentos (PDF, Office, OpenDocument, RTF) se adjuntan y los archivos o carpetas de la carpeta de trabajo se mencionan con `@ruta`. Las imágenes del portapapeles se pegan directamente como adjuntos.
- **Atajos de teclado personalizables.** Ajustes → Atajos de teclado permite cambiar cada combinación, sin duplicados ni combinaciones reservadas. Nuevos atajos: Ctrl+J muestra u oculta el Workbench, Ctrl+Shift+G abre Cambios, Ctrl+Shift+L abre Live Preview y Alt+M cambia al siguiente agente.
- **Live Preview con control del servidor.** Un chip muestra el servidor de desarrollo en marcha con la opción «Detener servidor», que cierra también sus procesos hijos. Un ajuste opcional lo detiene al cerrar Live Preview o al cambiar de proyecto, y la vista previa ya no tapa los menús y diálogos que se abren encima.
- **Títulos de conversación más limpios.** El título automático es una frase corta y legible, sin bloques de código, etiquetas del sistema, URLs largas, rutas ni marcas de Markdown.
- **Preguntas coherentes en Claude y Codex.** Si un agente hace una pregunta que Duovra no puede mostrar, recibe un rechazo explícito en ambos agentes en lugar de una aprobación genérica.
- **Icono nuevo.** Duovra estrena icono de aplicación con forma squircle en el estilo Graphite.

### English

- **Edit and resend.** Edit one of your messages in place and resend it: Duovra discards that message and everything after it, and the agent continues from that point.
- **Drag and paste into the chat.** Drop files onto the conversation: images and documents (PDF, Office, OpenDocument, RTF) are attached, and files or folders inside the working folder are mentioned with `@path`. Clipboard images are pasted straight in as attachments.
- **Customizable keyboard shortcuts.** Settings → Keyboard shortcuts lets you change every combination, with no duplicates or reserved combinations. New shortcuts: Ctrl+J shows or hides the Workbench, Ctrl+Shift+G opens Changes, Ctrl+Shift+L opens Live Preview and Alt+M switches to the next agent.
- **Live Preview with server control.** A chip shows the running dev server with a “Stop server” option that also closes its child processes. An optional setting stops it when you close Live Preview or switch projects, and the preview no longer covers menus and dialogs opened on top of it.
- **Cleaner conversation titles.** Automatic titles are a short, readable phrase, without code blocks, system tags, long URLs, paths or Markdown marks.
- **Consistent questions in Claude and Codex.** If an agent asks a question Duovra cannot display, both agents now receive an explicit refusal instead of a generic approval.
- **New icon.** Duovra gets a new squircle app icon in the Graphite style.

## 1.0.22

**Workbench**

### Español

- **Workbench más cómodo.** El panel se redimensiona arrastrando su borde izquierdo y recuerda el ancho. Un botón de la cabecera alterna entre el ancho estándar y la vista amplia (50 %). Las pestañas muestran badges de errores y cambios.
- **Actividad más clara.** Un resumen compacto muestra duración, operaciones, incidencias y el reparto por tipo. La línea de tiempo se filtra por ediciones, comandos o errores; cada fila indica el archivo o comando real, su duración y su estado, agrupa las lecturas seguidas y se despliega para ver la salida, los parámetros o el fragmento editado.
- **Archivos con búsqueda.** Búsqueda instantánea, filtro de modificados, iconos por extensión y estado Git (M, U, A). Al pasar el ratón puedes mencionar el archivo en el chat con `@ruta` o copiar su ruta relativa, y el visor integrado muestra números de línea y resaltado.
- **Cambios con acciones de Git.** Alterna entre el último turno del agente y el estado de Git, con contadores de preparados, sin preparar y sin seguimiento. Prepara, quita del índice o descarta (con confirmación) por archivo o por grupo, y revisa el diff con navegación entre cambios y vista unificada o dividida.
- **Live Preview más directo.** La barra de direcciones entiende puertos, `localhost`, dominios y archivos `.html`, con historial. Solo se comprueban puertos de hosts locales, por lo que desaparece el falso aviso del puerto 443. Muestra los servidores que escuchan, inicia el servidor dev del proyecto, ofrece tamaños Escritorio, Tablet y Móvil, recarga al terminar las ediciones del agente y envía errores de consola o capturas al chat.
- **Mascota y permisos sin sobresaltos.** La mascota ya no aparece a la izquierda ni salta desde el centro al abrir un chat. El botón de permisos pierde el punto ámbar y su menú empieza directamente en los permisos del agente.

### English

- **A more comfortable Workbench.** Resize the panel by dragging its left edge; it remembers the width. A header button switches between the standard width and the wide view (50%). Tabs show badges for errors and changes.
- **Clearer Activity.** A compact summary shows duration, operations, issues and the breakdown by type. The timeline can be filtered by edits, commands or errors; each row shows the actual file or command, its duration and status, groups consecutive reads and expands to show the output, parameters or edited snippet.
- **Files with search.** Instant search, a modified-files filter, icons by extension and Git status (M, U, A). On hover you can mention the file in the chat with `@path` or copy its relative path, and the built-in viewer shows line numbers and highlighting.
- **Changes with Git actions.** Switch between the agent's last turn and the Git status, with counters for staged, unstaged and untracked files. Stage, unstage or discard (with confirmation) per file or per group, and review the diff with change navigation and a unified or split view.
- **More direct Live Preview.** The address bar understands ports, `localhost`, domains and `.html` files, with history. Only local hosts are port-checked, so the false port 443 warning is gone. It lists listening servers, starts the project's dev server, offers Desktop, Tablet and Mobile sizes, reloads when the agent finishes editing and sends console errors or screenshots to the chat.
- **Steadier mascot and permissions.** The mascot no longer appears on the left or jumps from the center when a chat opens. The permissions button drops its amber dot and its menu now starts directly with the agent's permissions.

## 1.0.21

**Clarity**

### Español

- **Cuotas automáticas.** Las cuotas se actualizan solas al terminar o detener un turno, al volver a la ventana si la lectura tiene más de 15 segundos y cada 45 segundos mientras la ventana está visible. Cada proveedor se consulta en paralelo y por separado: si una lectura automática falla, se conserva el último valor válido y se reintenta en silencio. Un clic en el orbe fuerza una lectura nueva y el tooltip indica la antigüedad del dato.
- **Cuotas más ligeras.** Cada proveedor tiene un límite de 4,5 segundos y las lecturas de menos de 10 segundos se reutilizan sin volver a arrancar `claude` ni `agy`. Codex muestra al instante su última cuota guardada.
- **Estadísticas rediseñadas.** Estadísticas ocupa todo el ancho de la ventana. El importe principal es el coste real con caché y el ahorro aparece como dato secundario. Incluye indicadores con minigráfica, barras diarias con eje en dólares, leyenda interactiva y detalle por día, un gráfico circular por proveedor y una tabla por modelo con su tasa de éxito.
- **Ajustes en nueve bloques.** Los Ajustes se organizan en nueve bloques temáticos con un índice agrupado. Los enlaces a las secciones anteriores siguen llevando a su nuevo lugar.

### English

- **Automatic quotas.** Quotas now refresh on their own when a turn finishes or is stopped, when you return to the window and the reading is older than 15 seconds, and every 45 seconds while the window is visible. Each provider is queried in parallel and independently: if an automatic reading fails, the last valid value is kept and retried silently. Clicking the orb forces a fresh reading and the tooltip shows how old the data is.
- **Lighter quotas.** Each provider has a 4.5-second limit and readings under 10 seconds old are reused without launching `claude` or `agy` again. Codex shows its last saved quota instantly.
- **Redesigned Statistics.** Statistics now spans the full window width. The headline figure is the real cost including cache, with savings shown as a secondary figure. It adds KPIs with sparklines, daily bars with a dollar axis, an interactive legend and per-day details, a donut chart by provider and a per-model table with its success rate.
- **Settings in nine groups.** Settings are organized into nine themed groups with a grouped index. Links to the previous sections still lead to their new place.

## 1.0.20

**Continuity**

### Español

- **Relevo entre agentes.** Al cambiar entre Claude, Codex y Google, el agente que entra recibe el objetivo inicial, las decisiones tomadas y los archivos leídos o modificados, dentro del presupuesto de contexto y sin alterar el mensaje visible. Cada proveedor conserva su propia sesión nativa: ya no se envía la sesión de un proveedor o de otra cuenta a la CLI de otro.
- **Medidor de contexto fiable.** La ventana de contexto suma correctamente las lecturas y escrituras de caché de Claude y Google, no retrocede a 0 durante el streaming salvo tras una compactación y recupera el último valor válido al recargar una conversación.
- **Cuotas más rápidas.** Las cuotas de los tres proveedores se consultan en paralelo con un límite de 5 segundos cada una: se muestran al instante los últimos datos guardados y se actualizan en segundo plano al terminar cada turno, al agotarse una cuota y al cambiar de proveedor o modelo.
- **Acciones de Google y estabilidad.** Cada acción de Google muestra el comando o la ruta real (lecturas, ediciones, búsquedas y terminal). Se corrige el error «Cannot read properties of null» que podían provocar campos vacíos en el streaming o en conversaciones guardadas.
- **Ajustes y Estadísticas.** Estadísticas se abre a pantalla completa con cifras de hasta dos decimales, los Ajustes se reorganizan y se corrigen los desplegables de modelos. Se retira el modo Duo experimental, y la mascota de Google pierde su aura fija para igualarse a las demás.
- **Enlaces y tablas.** Con un espacio activo, los enlaces del chat se abren en Live Preview (Ctrl/Cmd+clic sigue usando el navegador). Las tablas Markdown se desplazan en horizontal, alinean las cifras y ya no parpadean mientras se escriben, y el panel de cambios identifica bien al proveedor del último turno.
- **Seguridad.** Dependencias actualizadas por avisos de Dependabot: `dompurify` 3.5.1 y `cookie` 0.18.3.

### English

- **Agent handoff.** When switching between Claude, Codex and Google, the incoming agent receives the initial goal, the decisions made and the files read or changed, within the context budget and without altering the visible message. Each provider keeps its own native session: one provider's (or another account's) session is no longer sent to another provider's CLI.
- **Reliable context meter.** The context window now adds Claude and Google cache reads and writes correctly, no longer drops to 0 while streaming except after a compaction, and restores the last valid reading when a conversation is reloaded.
- **Faster quotas.** Quotas for all three providers are fetched in parallel with a 5-second limit each: the last saved data appears instantly and refreshes in the background after each turn, when a quota runs out and when switching provider or model.
- **Google actions and stability.** Every Google action shows the real command or path (reads, edits, searches and terminal). Fixes the “Cannot read properties of null” error that empty fields in streaming or saved conversations could cause.
- **Settings and Statistics.** Statistics opens full screen with figures rounded to two decimals, Settings are reorganized and the model dropdowns are fixed. The experimental Duo mode is removed, and Google's mascot drops its fixed aura to match the others.
- **Links and tables.** With an active workspace, chat links open in Live Preview (Ctrl/Cmd+click still uses the browser). Markdown tables scroll horizontally, align numbers and no longer flicker while streaming, and the changes panel correctly names the provider of the latest turn.
- **Security.** Dependencies updated for Dependabot advisories: `dompurify` 3.5.1 and `cookie` 0.18.3.

## 1.0.19

**Three Providers**

### Español

- **Google como tercer proveedor.** Duovra integra Antigravity CLI (`agy`) con su propia sesión de Google: streaming, continuidad de la conversación, catálogo de modelos Gemini 4 con su esfuerzo y cancelación limpia. Los permisos se eligen por perfil (solo lectura, aceptar ediciones o automático); Antigravity no pregunta en Duovra, así que lo que el perfil no permite se deniega y se muestra en el chat.
- **Orchestrator.** El selector de modelos de Google tiene un grupo propio para Orchestrator (planificador + ejecutor de Google en una sola tarea), sin control de esfuerzo y claramente separado de Duo, que sigue siendo experimental y sin Google en esta versión.
- **Nexo y la identidad de Google.** Nueva mascota Nexo, una gema facetada con dos núcleos que se separan al planificar y se enlazan al trabajar, y un violeta azulado único para Google en acentos, brillos, insignias, cuotas y estadísticas.
- **Cuotas.** Una sola tarjeta de cuota para Claude, Codex y Google, estable al refrescar. La cuota de Claude se lee de nuevo de forma independiente con Claude Code 2.1.325 y la de Google con `agy usage`, con sus ventanas de 5 horas y semanal.
- **Un chat igual para todos.** Claude, Codex y Google comparten los mismos bloques de actividad. Los comandos fallidos de Claude muestran su código real, los archivos nuevos que escribe Claude muestran sus líneas y su razonamiento ya no se presenta como un resumen.
- **Estadísticas y Actividad.** El total de tokens ya no cuenta la caché (se informa aparte) y se añade un coste equivalente orientativo a tarifa de API. Los totales de Claude bajan respecto a 1.0.18 por este cambio de criterio. Actividad muestra la última versión del plan y agrupa las operaciones; las sesiones importadas largas conservan sus mensajes más recientes.
- **Novedades.** El aviso de actualización muestra las novedades en tu idioma y una nueva vista Novedades, en el menú Ayuda del Dock, reúne el historial de la aplicación en español e inglés.

### English

- **Google as a third provider.** Duovra integrates Antigravity CLI (`agy`) with your own Google session: streaming, conversation continuity, the Gemini 4 model catalog with its effort levels, and clean cancellation. Permissions are chosen as a profile (read-only, accept edits or automatic); Antigravity does not ask inside Duovra, so anything the profile does not allow is denied and shown in the chat.
- **Orchestrator.** Google's model picker has its own Orchestrator group (Google's planner + executor in a single task), without an effort control and clearly separate from Duo, which remains experimental and without Google in this version.
- **Nexo and Google's identity.** A new mascot, Nexo: a faceted gem with two cores that split apart while planning and link up while working, plus a single blue-violet for Google across accents, glows, badges, quotas and statistics.
- **Quotas.** A single quota card for Claude, Codex and Google that stays stable while refreshing. Claude's quota is read independently again with Claude Code 2.1.325, and Google's with `agy usage`, including its 5-hour and weekly windows.
- **The same chat for everyone.** Claude, Codex and Google share the same activity blocks. Failed Claude commands show their real exit code, new files written by Claude show their lines, and its reasoning is no longer labeled as a summary.
- **Statistics and Activity.** Token totals no longer include cache (reported separately), and an indicative API-rate cost equivalent is added. Claude's totals drop compared with 1.0.18 because of this change. Activity shows the latest plan revision and groups operations; long imported sessions keep their most recent messages.
- **What's New.** The update notice shows what's new in your language, and a new What's New view, in the Dock's Help menu, gathers the app's history in English and Spanish.

## 1.0.18

**Recovery & Refinement**

### Español

- **Workbench y archivos.** Recupera la fluidez visual al abrir y cerrar Workbench sin provocar reflujo en el chat y acelera el cambio entre pestañas. Separa los cambios seguidos de Git de los archivos sin seguimiento (plegados por defecto), agiliza el visor de diffs, actualiza en vivo el resumen de archivos modificados y amplía la resolución de enlaces locales.
- **Chat, desplazamiento y mascotas.** Recupera la estabilidad del desplazamiento y del ancla de lectura en conversaciones largas, junto con el movimiento y posicionamiento de Aura y Flujo.
- **Cuotas y preferencias.** Refina la estructura visual y la coherencia de porcentaje restante de las cuotas, añade el bloqueo semanal unificado, centra el giro del indicador de refresco y garantiza la persistencia y aplicación de las preferencias habituales de esfuerzo y permisos. El sondeo independiente experimental de cuota de Claude continúa desactivado; la continuación automática de Codex se ha validado mediante simulación y sigue pendiente de validación con cuenta real.
- **Imágenes en comandos.** Agrupa las imágenes generadas o leídas por herramientas dentro del bloque de actividad de cada turno, sin cargarlas mientras permanece contraído.
- **Modo Duo experimental.** Modo Duo pasa a ser una funcionalidad experimental desactivada por defecto en Ajustes → Funciones experimentales, conservando la configuración guardada y el historial de ejecuciones previas.
- **Estadísticas voluntarias.** Al actualizar se conservan, con su versión de origen, los agregados que 1.0.17 dejó pendientes de enviar.

### English

- **Workbench and files.** Restores smooth opening and closing of Workbench without chat reflow and speeds up switching between tabs. Separates tracked Git changes from untracked files (collapsed by default), speeds up the diff viewer, updates the modified files summary live, and improves local link resolution.
- **Chat, scroll, and mascots.** Restores scroll and reading-anchor stability in long conversations, along with Aura and Flujo's movement and positioning.
- **Quotas and preferences.** Refines quota layout and remaining-percentage consistency, adds unified weekly blocking, centers the refresh spin indicator, and ensures default effort and permission preferences persist and apply reliably. Experimental standalone Claude quota probing remains disabled; automatic Codex continuation has been validated in simulation and remains pending validation with a real account.
- **Images inside commands.** Groups tool images inside each turn's activity block without loading them while collapsed.
- **Experimental Duo Mode.** Duo Mode is now an experimental feature disabled by default under Settings → Experimental features, while preserving saved settings and previous run history.
- **Voluntary statistics.** Data that 1.0.17 left pending on the device is kept with its original version when updating.

## 1.0.17

**Daily Experience**

### Español

- **Chat y Workbench.** Workbench se integra junto al chat cuando hay espacio y se superpone en ventanas estrechas. Se conserva el borrador al cambiar de vista. Desde Live Preview se puede llevar una selección al compositor como nota.
- **Ventana.** El arranque maximizado conserva una posición de restauración utilizable.
- **Cuotas.** Los indicadores distinguen el uso medido de la disponibilidad efectiva. Si Codex se detiene por cuota, puedes autorizar una continuación cuando se confirme la renovación. El sondeo autenticado de Claude permanece desactivado.
- **Archivos y actividad.** El chat muestra imágenes de las herramientas. Workbench mantiene accesibles Actividad, los cambios y los archivos al cambiar de tamaño.

### English

- **Chat and Workbench.** Workbench sits alongside the chat when space allows and opens as an overlay in narrower windows. Drafts stay in place when switching views. Selections in Live Preview can be sent to the composer as notes.
- **Window.** Starting maximized preserves a usable restored window position.
- **Quotas.** Indicators distinguish measured usage from effective availability. When Codex stops at a quota limit, you can authorize it to continue once the reset is confirmed. Authenticated Claude probing remains disabled.
- **Files and activity.** Chat displays tool images. Workbench keeps Activity, changes, and files accessible as the window resizes.

## 1.0.16

**Clarity & Refinement**

### Español

- **Duo más claro.** La tarjeta muestra una sola duración, el objetivo y una pista de fases con el agente y la acción reales. Junto a la decisión se puede leer el objetivo completo aunque el original haya quedado fuera de vista. La revisión independiente solo se da por hecha cuando existe; *Terminar aquí* y *Detener Duo* quedan claramente separados.
- **Workbench y archivos.** El resumen del turno cabe en ventanas pequeñas sin perder la cabecera; los archivos con el mismo nombre se distinguen por su carpeta en pestañas, listas y diferencias; el contador de Git refleja el árbol real.
- **Live Preview.** Detecta servidores locales del proyecto y distingue un puerto disponible de una página que no carga. Al ampliar la vista, el teclado se queda dentro y el foco vuelve a su sitio al reducirla.
- **Visores.** Diagramas, HTML y vistas interactivas se amplían y vuelven sin recargarse ni perder su estado.
- **Ajustes, cuentas y cuota.** Cada proveedor agrupa su cuenta activa, su conexión y su cuota; las cuentas se activan con teclado y la cuota restante y la usada suman 100 %. Las filas se recolocan cuando falta espacio.
- **Proyecto y actividad.** El nombre del proyecto no se recorta por una rama o una conversación largas; los contadores de actividad distinguen conversaciones en ejecución, que necesitan atención y en cola.
- **Reportes y actualizaciones.** El formulario de reporte mantiene sus acciones visibles e indica qué campo hay que revisar; la pantalla de actualización explica cada paso y el cierre y la reapertura.
- **Estadísticas voluntarias.** Al actualizar se conservan, con su versión de origen, los datos que 1.0.15 dejó pendientes de enviar.

### English

- **Clearer Duo.** The card shows a single duration, the objective and a phase track with the actual agent and action. Next to a decision you can read the full objective even when the original has scrolled out of view. Independent review is only reported when it happened; *Finish here* and *Stop Duo* are clearly separated.
- **Workbench and files.** The turn summary fits small windows without losing its header; files with the same name are told apart by their folder in tabs, lists and diffs; the Git badge reflects the real tree.
- **Live Preview.** Detects the project's local servers and tells an available port apart from a page that fails to load. When the view is expanded, the keyboard stays inside and focus returns when it is reduced.
- **Viewers.** Diagrams, HTML and interactive views expand and return without reloading or losing their state.
- **Settings, accounts and quota.** Each provider groups its active account, connection and quota; accounts can be switched with the keyboard, and remaining and used quota add up to 100 %. Rows reflow when space runs out.
- **Project and activity.** The project name is no longer cut off by a long branch or conversation; activity counters separate running conversations, those that need attention and queued ones.
- **Reports and updates.** The report form keeps its actions visible and points to the field to review; the update screen explains each step, including closing and reopening.
- **Voluntary statistics.** Data that 1.0.15 left pending on the device is kept, with its original version, when updating.

## 1.0.15

**Security & Simplicity**

### Español

- **Seguridad reforzada.** Revisión de seguridad completa del lanzamiento de las CLI, los procesos, las rutas de archivos, la comunicación entre la interfaz y la aplicación y la cadena de publicación. Las CLI se inician sin una capa de shell construida a mano; cancelar o agotar el tiempo de una tarea termina todos sus procesos; los archivos de un proyecto enlazados desde fuera de él (hardlinks) no se leen ni se referencian; la barra de Live Preview solo usa sus propias órdenes.
- **Archivos y carpetas que eliges tú.** Los adjuntos y las carpetas de cuenta solo se aceptan si los eliges en el selector de Windows o los arrastras a la ventana. Los borradores guardados con versiones anteriores siguen funcionando.
- **Duo Mode en un solo panel.** El botón Duo abre un panel sin submenús con la modalidad, los tres papeles con su modelo y esfuerzo, la revisión del plan y los permisos de Codex; los límites quedan en *Avanzado*. Ajustes → Duo Mode usa el mismo panel para los valores predeterminados.
- **Dock global.** Una barra vertical siempre visible reúne la navegación (conversaciones, actividad, estadísticas), la actualización, el apoyo, la ayuda y Ajustes. La barra lateral queda solo para las conversaciones y se oculta con Ctrl+B.
- **Cuota a la vista.** Dos indicadores circulares muestran la cuota restante de Claude Code y de Codex con los datos que ya comunican los proveedores (sin consultas periódicas): verde, ámbar o rojo, y gris si la lectura se ha quedado antigua. Al pulsarlos se ven las ventanas de uso y su renovación.
- **Publicación más segura.** La compilación y la firma de las versiones se hacen en trabajos separados: la clave de firma nunca está donde se compila el código y solo firma una distribución idéntica a la revisada.
- **pnpm.** Los proyectos con pnpm funcionan con normalidad; los archivos de `node_modules` que pnpm enlaza desde su almacén global no se abren en el visor del Workbench, por la protección frente a hardlinks.
- **Estadísticas voluntarias.** Al actualizar se conservan, con su versión de origen, los datos que 1.0.14 dejó pendientes de enviar.

### English

- **Hardened security.** A full security review of how Duovra launches the CLIs, manages processes, resolves file paths, talks between the interface and the app, and builds releases. The CLIs start without a hand-built shell layer; cancelling or timing out a task ends all of its processes; project files hard-linked from outside the project are neither read nor referenced; the Live Preview bar can only use its own commands.
- **Files and folders you choose.** Attachments and account folders are accepted only when you pick them in the Windows dialog or drag them onto the window. Drafts saved by earlier versions keep working.
- **Duo Mode in one panel.** The Duo button opens a panel without submenus: mode, the three roles with their model and effort, plan review and Codex permissions; limits live under *Advanced*. Settings → Duo Mode uses the same panel for the defaults.
- **Global Dock.** An always-visible vertical bar brings together navigation (conversations, activity, statistics), updates, support, help and Settings. The sidebar is now only for conversations and hides with Ctrl+B.
- **Quota at a glance.** Two round indicators show the remaining Claude Code and Codex quota from the data the providers already report (no polling): green, amber or red, and grey when the reading is out of date. Click one to see each usage window and when it resets.
- **Safer releases.** Building and signing run as separate jobs: the signing key is never where the code is compiled, and it only signs a distribution identical to the reviewed one.
- **pnpm.** pnpm projects work normally; `node_modules` files that pnpm hard-links from its global store don't open in the Workbench viewer, because of the hard-link protection.
- **Voluntary statistics.** Data that 1.0.14 left pending on the device is kept, with its original version, when updating.

## 1.0.14

**Experience & Efficiency**

### Español

- **Chat más tranquilo.** Comandos, ediciones y errores de comandos aparecen contraídos (el fallo se ve en su insignia y se despliega al pulsar); las notas de progreso de Codex y Claude usan el mismo color principal; las respuestas se revelan de forma progresiva sobre el streaming real, sin saltos de desplazamiento.
- **Preguntas de Codex con opciones.** La tarjeta entrega las respuestas asíncronas al turno activo mediante `turn/steer`; las preguntas síncronas usan su respuesta nativa.
- **Compositor más limpio.** El agente se identifica por su mascota junto a modelo y esfuerzo; modo de trabajo y permisos pasan a iconos junto a Enviar.
- **Duo Mode más sencillo.** Modalidades en lenguaje llano (*Rápido*, *Con revisión*, *Automático*), inicio sin esperar la aprobación del plan y permisos de Codex en el propio menú de Duo; modelos y límites, en Opciones avanzadas. Progreso de una línea, transferencias internas ocultas por defecto y respuestas de cada fase resumidas. Sin límite de duración por defecto: si una fase pasa 20 minutos sin actividad del proveedor, Duo se detiene y pregunta.
- **Objetivos honestos y continuar.** El resultado depende de los requisitos (cumplido, parcial, bloqueado o pendiente de verificar), no solo del veredicto del revisor. «Continuar y resolver lo pendiente» corrige desde el trabajo hecho, también lo menor.
- **Menos consumo en Duo.** La revisión empieza en una sesión nueva, las fases no reenvían su propia ejecución como historial, el plan viaja compacto y es más conciso, y el constructor parte de los archivos ya identificados.
- **Contexto en vivo.** El indicador muestra la ocupación durante la respuesta, también con Claude Code cuando el proveedor da datos fiables.
- **Autorizaciones.** Varias solicitudes a la vez se aprueban o rechazan juntas (solo para ese uso). «Aprobar en esta sesión» recuerda la solicitud exacta con su cuenta, conversación, sesión y permisos, sin instalar reglas amplias ni permanentes.
- **Ajustes y Workbench.** Privacidad con los controles primero y la política enlazada; cuotas y cuentas sin detalles técnicos; estadísticas más útiles; Workbench con errores contraídos.
- **Notificaciones.** Nombre «Duovra» y logotipo actual también si quedaba el acceso directo de la beta.
- **Inicio de conversaciones.** Consultar de nuevo el estado de la aplicación conserva la conversación provisional abierta; la limpieza de chats vacíos se hace solo al arrancar. Corrige el envío de Duo tras cambiar su aprobación automática.
- **Estadísticas voluntarias.** Al actualizar se conservan, con su versión de origen, los datos que 1.0.13 dejó en el equipo.

### English

- **Calmer chat.** Commands, edits and command errors start collapsed (failures keep a visible badge); Codex and Claude progress notes share the primary text colour; answers are revealed progressively over the real stream without scroll jumps.
- **Codex questions with options.** The card delivers asynchronous answers into the active turn through `turn/steer`; synchronous questions use their native response.
- **Cleaner composer.** The agent is shown by its mascot next to model and effort; work mode and permissions become icons next to Send.
- **Simpler Duo Mode.** Plain-language modes (*Quick*, *With review*, *Automatic*), start without waiting for plan approval and Codex permissions right in the Duo menu; models and limits under Advanced options. One-line progress, internal hand-offs hidden by default and phase answers summarised. No time limit by default: if a phase spends 20 minutes without provider activity, Duo stops and asks.
- **Honest goals and continue.** The outcome follows the requirements (met, partial, blocked or pending verification), not only the reviewer's verdict. “Continue and resolve what's pending” fixes from the work already done, minor items included.
- **Lower Duo usage.** The review starts in a fresh session, phases no longer resend their own run as history, the plan travels compact and is more concise, and the builder starts from the files already identified.
- **Live context.** The indicator updates while the agent responds, Claude Code included when the provider reports reliable data.
- **Approvals.** Several pending requests can be approved or declined together (for that use only). “Approve for this session” remembers the exact request within its account, conversation, session and permissions, without installing broad or permanent rules.
- **Settings and Workbench.** Privacy with controls first and the published policy linked; quotas and accounts without technical details; more useful statistics; Workbench with collapsed errors.
- **Notifications.** “Duovra” name and current logo even if the beta shortcut was still present.
- **Conversation initialization.** Refreshing the application snapshot preserves the open provisional conversation; empty-chat cleanup runs only at startup. This fixes Duo submission after changing automatic plan approval.
- **Voluntary statistics.** Data left on the device by 1.0.13 is kept, with its original version, when updating.

## 1.0.13

**Duo Mode**

### Español

**Claude planifica. Codex construye. Claude verifica. Duovra coordina.**

Duo Mode convierte una sola solicitud en un trabajo coordinado entre Claude Code y Codex: Claude piensa, Codex construye y Duovra los conecta, dentro de tu conversación y con las CLI que ya tienes instaladas.

- **Tres modalidades.** *Planificar y construir*: Claude analiza el proyecto y prepara un plan; Codex lo implementa. *Verificado* (recomendada): además, Claude revisa los cambios efectivos. *Autónomo*: Codex corrige lo que encuentre Claude y Claude vuelve a revisar, hasta cumplir los criterios de aceptación o alcanzar los límites que configures (3 ciclos por defecto). Las sugerencias cosméticas nunca abren otro ciclo.
- **En el compositor.** Un botón «Duo» muestra la cadena de modelos (`Duo · Opus → Sol → Opus`) y reúne en un menú la modalidad, los modelos de cada fase y la aprobación del plan. Con Duo activo, lo que escribes durante la ejecución se entrega como instrucción en la siguiente fase.
- **Modelos reales, sin sustituciones silenciosas.** Duovra elige Claude Opus para planificar y revisar y un modelo Sol de Codex para construir a partir de los catálogos de tu cuenta. Si no están disponibles, te lo indica y solo usa un modelo alternativo si lo autorizas en Ajustes → Duo Mode.
- **Plan aprobado antes de tocar nada.** Claude planifica y revisa sin poder modificar el proyecto: en esas fases Claude Code se inicia en modo restringido con solo herramientas de lectura (sin comandos, subagentes, MCP ni web, y sin salir de la carpeta del proyecto), y Duovra comprueba además con Git que nada cambió. En esas fases no se aplican los ajustes personales de Claude Code (`settings.json`). Puedes aprobar el plan, pedir cambios o cancelar; la continuación automática se detiene si hay decisiones pendientes u operaciones que no pediste.
- **Evidencias, no promesas.** Duovra contrasta lo que declara cada agente con lo que observa (cambios de Git y comandos con su código de salida) y muestra un nivel de verificación honesto. Un «aprobado» nunca se presenta como ausencia de errores.
- **Progreso claro y control total.** Una tarjeta en la conversación muestra cada fase con su agente, modelo y estado, el ciclo, el tiempo y el resultado final, con acceso a las respuestas completas y a lo que se transfirió a cada agente. Puedes pausar entre fases, detener, repetir solo la revisión o terminar con el resultado actual. Activity Center agrupa la ejecución en una sola fila.
- **Seguro ante cierres.** El estado se guarda en la base de datos local; tras un cierre inesperado, Duovra deja la ejecución en un punto seguro y nunca repite sola una fase que pudo modificar archivos.
- **Permisos intactos.** Codex trabaja con el sandbox y la aprobación que elegiste. Ningún plan ni informe puede aprobar herramientas, ampliar permisos ni autorizar operaciones externas.
- **Privacidad.** Duo comparte con Claude Code y Codex el contexto necesario de la conversación, como cualquier mensaje. No hay servidores ni cuentas nuevas y las estadísticas voluntarias no cambian.
- **Actualización.** Se añaden dos tablas a la base de datos local sin cambiar su versión de esquema, de modo que una versión anterior no la rechaza por versión (no se ha probado una vuelta atrás con el instalador de 1.0.12). Haz una copia de tus datos antes de actualizar.

### English

**Claude plans. Codex builds. Claude verifies. Duovra coordinates.**

Duo Mode turns a single request into coordinated work between Claude Code and Codex: Claude thinks, Codex builds and Duovra connects them, inside your conversation and with the CLIs you already have installed.

- **Three modes.** *Plan and build*: Claude analyzes the project and prepares a plan; Codex implements it. *Verified* (recommended): Claude also reviews the actual changes. *Autonomous*: Codex fixes what Claude finds and Claude reviews again, until the acceptance criteria are met or the limits you set are reached (3 cycles by default). Cosmetic suggestions never open another cycle.
- **In the composer.** A "Duo" button shows the model chain (`Duo · Opus → Sol → Opus`) and gathers the mode, the model for each phase and plan approval in one menu. While Duo is running, what you type is delivered as an instruction in the next phase.
- **Real models, no silent substitutions.** Duovra picks Claude Opus to plan and review and a Codex Sol model to build, from your account's catalogs. If they are not available, it tells you and only uses an alternative model if you authorize it in Settings → Duo Mode.
- **An approved plan before anything changes.** Claude plans and reviews without being able to modify the project: in those phases Claude Code starts in restricted mode with read-only tools only (no commands, subagents, MCP or web, and no access outside the project folder), and Duovra also checks with Git that nothing changed. Your personal Claude Code settings (`settings.json`) do not apply in those phases. You can approve the plan, request changes or cancel; automatic continuation stops if there are pending decisions or operations you did not ask for.
- **Evidence, not promises.** Duovra compares what each agent declares with what it observes (Git changes and commands with their exit codes) and shows an honest verification level. An "approved" review is never presented as a guarantee of no bugs.
- **Clear progress and full control.** A card in the conversation shows each phase with its agent, model and status, the cycle, the elapsed time and the final result, with access to the full responses and to what was handed to each agent. You can pause between phases, stop, rerun just the review or finish with the current result. Activity Center groups the run in a single row.
- **Safe across restarts.** State is stored in the local database; after an unexpected close, Duovra leaves the run at a safe point and never repeats a phase that may have modified files on its own.
- **Permissions untouched.** Codex works with the sandbox and approval you chose. No plan or report can approve tools, expand permissions or authorize external operations.
- **Privacy.** Duo shares the necessary conversation context with Claude Code and Codex, like any message. There are no new servers or accounts and the voluntary statistics do not change.
- **Upgrading.** Two tables are added to the local database without changing its schema version, so an earlier version does not reject it because of the version (rolling back with the 1.0.12 installer has not been tested). Back up your data before upgrading.

## 1.0.12

**Stability & Quality · Telemetry & Analytics**

### Español

Una versión dedicada a la fiabilidad: corrige las incidencias de la auditoría integral de 1.0.11 e incorpora unas estadísticas de uso voluntarias, sin identificadores, que solo se comparten si las aceptas.

- **Tus datos, mejor protegidos.** Restaurar una copia ya no impide crear o restaurar otras; la copia que se restaura es exactamente la que confirmaste, y una restauración interrumpida se reconcilia o revierte al iniciar. Si falla el guardado de una respuesta, Duovra la conserva y la reintenta sin volver a ejecutar el turno. Los borradores y sus adjuntos se guardan antes de cerrar la ventana, también desde el botón nativo.
- **Cuenta y permisos explícitos.** Cada envío, encargo en cola, catálogo, cuota y compactación usa la cuenta que elegiste, nunca otra por omisión. Los permisos se fijan al aceptar el envío y una revisión de Codex no da por aplicados permisos que no transmitió.
- **Agentes más fiables.** Duovra distingue un rechazo de Codex de un resultado incierto y no reenvía nada que pudo aceptarse. El texto definitivo de Claude sustituye a un streaming incompleto. Las imágenes que no se pueden adjuntar se comunican antes de enviar. Los planes aprobados viajan completos aunque la sesión se reconstruya, las preguntas conservan sus opciones exactas y un plan repetido ya no oculta la tarjeta que admite decisiones.
- **Memoria y contexto coherentes.** Retirar un recuerdo durante su primera entrega conserva el aviso para el siguiente turno, y tras una compactación con reenvío activado los recuerdos vuelven a enviarse.
- **Workbench, worktrees y Live Preview.** El parser de diffs y el de estado Git interpretan correctamente contenidos y nombres especiales; los diffs grandes se calculan bastante más rápido con el mismo resultado. Reparar un worktree comprueba su identidad. Cada servidor de Live Preview se controla como un grupo de procesos: Detener actúa sobre todo el árbol y comunica cualquier fallo. No se elimina un espacio con su servidor en marcha ni se supera el máximo de vistas. Los comandos de servidor que contienen comillas se ejecutan tal como se escribieron.
- **Interfaz y accesibilidad.** Los controles segmentados siguen el patrón de radio (flechas, Inicio/Fin y nombre de grupo), los menús largos se desplazan dentro de la ventana, el zoom aplica siempre el último ajuste y quedan traducidos al inglés los textos que permanecían en español. La paleta de comandos ya no falla con títulos Unicode como «İstanbul» y la captura de Live Preview se abre centrada.
- **Privacidad.** Las notificaciones de Windows no incluyen títulos ni texto de tus mensajes, los diagnósticos ocultan credenciales antes de guardarse y el inspector de Live Preview no adjunta valores de formularios.
- **Estadísticas voluntarias, anonimizadas desde el origen.** La primera vez que abres Duovra, un aviso te pregunta una sola vez si quieres compartir estadísticas. «Compartir estadísticas» y «Continuar sin estadísticas» son igual de sencillos, ninguna opción está preseleccionada y rechazar no limita ninguna función. Nada se recoge ni se envía antes de aceptar. Puedes retirar el consentimiento cuando quieras en Ajustes → Datos y diagnóstico: el efecto es inmediato y se borra lo pendiente en tu equipo. Si aceptas, Duovra calcula en tu equipo totales por día de 14 métricas de uso, rendimiento y estabilidad (aperturas, instalaciones nuevas y activas, mensajes, duración de las sesiones y tiempo de arranque por intervalos, familias de modelos, funciones, idioma, RAM y CPU por intervalos, cierres inesperados, errores y operaciones fallidas). Solo envía días ya cerrados, sin identificadores de instalación, usuario, sesión ni equipo, sin horas y sin valores exactos. Nunca incluye conversaciones, prompts, código, archivos, rutas ni credenciales. El panel privado del proyecto añade los contadores públicos de descargas de GitHub y no muestra cifras con menos de 3 aportaciones. Los totales se conservan un máximo de 90 días. Consulta la [política de privacidad](https://duovra.pages.dev/privacidad).
- **Web y privacidad.** La web oficial se traslada a [duovra.pages.dev](https://duovra.pages.dev) (Cloudflare Pages), sin analítica, cookies ni recursos de terceros; la dirección anterior redirige a ella. La política de privacidad completa se publica en español e inglés en la web y se abre desde el aviso inicial y desde Ajustes.
- **Actualización.** La base de datos pasa al esquema 2 y Duovra guarda automáticamente un respaldo previo a la migración. Para volver a una versión anterior no basta con reinstalarla: restaura ese respaldo con Duovra cerrada. Haz una copia de tus datos antes de actualizar.

### English

A release focused on reliability: it fixes the issues found in the full 1.0.11 audit and adds voluntary usage statistics without identifiers, shared only if you accept them.

- **Better protected data.** Restoring a backup no longer prevents creating or restoring others; the backup restored is exactly the one you confirmed, and an interrupted restore is reconciled or rolled back at startup. If saving a response fails, Duovra keeps it and retries without rerunning the turn. Drafts and their attachments are saved before the window closes, including through the native close button.
- **Explicit account and permissions.** Every send, queued task, catalog, quota and compaction uses the account you chose, never a fallback. Permissions are frozen when the request is accepted, and a Codex review never reports permissions it did not transmit as applied.
- **More reliable agents.** Duovra distinguishes a Codex rejection from an uncertain outcome and never resends something that may have been accepted. Claude's final text replaces incomplete streaming. Images that cannot be attached are reported before sending. Approved plans travel in full even when the session is rebuilt, questions keep their exact options, and a repeated plan no longer hides the card that accepts decisions.
- **Consistent memory and context.** Removing a memory during its first delivery keeps the withdrawal notice for the next turn, and after a compaction with resending enabled, memories are sent again.
- **Workbench, worktrees and Live Preview.** The diff and Git status parsers handle special content and file names correctly; large diffs are computed considerably faster with identical results. Repairing a worktree verifies its identity. Each Live Preview server is managed as a process group: Stop acts on the whole tree and reports any failure. A space cannot be deleted while its server is running, and the view limit is enforced. Server commands containing quotes now run exactly as typed.
- **Interface and accessibility.** Segmented controls follow the radio pattern (arrows, Home/End and a group name), long menus scroll within the window, zoom always applies the latest setting, and texts that remained in Spanish are now translated into English. The command palette no longer fails with Unicode titles such as “İstanbul”, and the Live Preview capture opens centered.
- **Privacy.** Windows notifications do not include titles or message text, diagnostics redact credentials before they are stored, and the Live Preview inspector does not attach form values.
- **Voluntary statistics, anonymized at the source.** The first time you open Duovra, a notice asks you once whether you want to share statistics. "Share statistics" and "Continue without statistics" are equally easy, neither is preselected, and declining limits no feature. Nothing is collected or sent before you accept. You can withdraw consent at any time in Settings → Data and diagnostics: it takes effect immediately and deletes what is pending on your computer. If you accept, Duovra computes on your computer daily totals for 14 usage, performance and stability metrics (launches, new and active installations, messages, session duration and startup time as ranges, model families, features, language, RAM and CPU as ranges, unexpected closes, errors and failed operations). It only sends days that have ended, with no installation, user, session or device identifier, no times of day and no exact values. Conversations, prompts, code, files, paths and credentials are never included. The project's private dashboard adds the public GitHub download counters and hides figures with fewer than 3 contributions. Totals are kept for at most 90 days. See the [privacy policy](https://duovra.pages.dev/en/privacy).
- **Website and privacy.** The official website moves to [duovra.pages.dev](https://duovra.pages.dev) (Cloudflare Pages), with no analytics, cookies or third-party resources; the previous address redirects to it. The full privacy policy is published in Spanish and English on the website and opens from the first-run notice and from Settings.
- **Upgrading.** The database moves to schema 2 and Duovra automatically keeps a pre-migration backup. Going back to an earlier version requires more than reinstalling it: restore that backup with Duovra closed. Back up your data before upgrading.

## 1.0.11

**Agent Experience**

### Español

Una experiencia de trabajo más completa con Claude Code y Codex: conserva el contexto, explora alternativas y controla cada ejecución sin salir de tu conversación.

- **Agentes y modelos que se adaptan a tu instalación.** El registro de capacidades distingue lo compatible, experimental y desconocido. El catálogo de modelos se actualiza desde cada CLI, con búsqueda, alias, razonamiento y velocidad cuando estén disponibles. Los detalles del turno distinguen el modelo solicitado del comunicado por el proveedor; los modelos retirados se identifican sin cambiar tu elección automáticamente.
- **Context Engine 2.0.** Alterna agentes con una transferencia de contexto más precisa, configurable y consciente de las entregas confirmadas. Crea, edita, fija y archiva recuerdos compartidos; conserva decisiones y restricciones sin repetir innecesariamente el historial. Consulta la ocupación cuando el proveedor la comunica y solicita la compactación nativa de una sesión de forma explícita, sin borrar el historial visible.
- **Session Manager.** Bifurca una conversación desde un mensaje, con su memoria histórica, adjuntos y preferencias; continúa una sesión nativa cuando existe un punto de bifurcación compatible, o reconstruye el contexto cuando no lo hay. Edita mensajes y prepara regeneraciones como nuevas ramas sin enviarlas automáticamente. Importa sesiones compatibles, exporta conversaciones, fíjalas o archívalas. El trabajo original se conserva; bifurcar no revierte archivos.
- **De la planificación a la ejecución.** Elige Construir o Planificar por conversación y agente, independientemente de los permisos. Revisa planes versionados, pide cambios, aprueba o rechaza, y pasa un plan aprobado al otro agente. Responde preguntas interactivas y solicitudes de aprobación desde el chat; las respuestas secretas no se guardan.
- **El compositor, a tu ritmo.** Escribe `/` para descubrir comandos rápidos y abrir herramientas; las acciones del proveedor requieren envío o confirmación explícita. Define un objetivo persistente de conversación, solicita una revisión nativa de código compatible y recibe errores con acciones útiles. Intervén en un turno de Codex cuando admite steering, añade mensajes a la cola o interrumpe y continúa sin duplicar ejecuciones. Las preferencias del encargo se conservan.
- **Activity Center.** Consulta desde la barra lateral qué conversaciones trabajan, esperan una decisión, tienen mensajes en cola o han terminado. Abre la conversación correspondiente o detén su ejecución. Workbench muestra tareas, dependencias, revisiones del progreso y subagentes cuando los comunica el proveedor; no inventa porcentajes ni estados finales.
- **Más fluidez, mismo Duovra.** Graphite Glass, Dominó V2, el acento oficial, Aura y Flujo mantienen su identidad. Los desplegables se abren en 150 ms y se cierran en 100 ms, con contenido saliente estable, interacción desactivada inmediatamente y respeto al movimiento reducido. Se mejoran la restauración de ventana, la navegación estrecha y la coordinación entre compositor y paneles.
- **Compatibilidad y actualización.** La planificación de Codex usa una capacidad experimental; Claude Code puede cambiar de modelo en configuraciones de planificación y no ofrece steering real en el transporte integrado. Algunos comandos de Claude siguen sin verificar; tareas y subagentes dependen del proveedor, y el progreso de Codex se ha comprobado con datos de prueba. Los objetivos de Duovra son memoria persistente, no turnos autónomos. Consulta [compatibilidad](docs/compatibility.md). La actualización desde 1.0.10 conserva el perfil mediante migraciones aditivas; respalda tus datos y, cuando se publique la versión firmada, actualiza desde Ajustes o extrae el ZIP portátil completo.

### English

A more complete workspace for Claude Code and Codex: keep context, explore alternatives, and control each run without leaving your conversation.

- **Agents and models that adapt to your installation.** The capability registry distinguishes supported, experimental and unknown features. Model catalogs come from each CLI, with search, aliases, reasoning effort and speed where available. Turn details distinguish the requested model from the one reported by the provider; retired models are identified without silently changing your choice.
- **Context Engine 2.0.** Switch agents with more precise, configurable context sharing that tracks confirmed deliveries. Create, edit, pin and archive shared memories; retain decisions and constraints without unnecessarily repeating history. View context usage when reported by the provider and explicitly request native session compaction without deleting visible chat history.
- **Session Manager.** Fork a conversation from a message with its historical memory, attachments and preferences; continue a native session when a compatible fork point exists, or rebuild context when it does not. Edit messages and prepare regenerations as new branches without automatically sending them. Import supported sessions, export conversations, pin or archive them. The original work stays intact; forking does not roll back files.
- **From planning to building.** Choose Build or Plan per conversation and agent, independently of permissions. Review versioned plans, request changes, approve or reject, and hand an approved plan to the other agent. Answer interactive questions and approval requests in chat; secret answers are not stored.
- **A composer that keeps up with you.** Type `/` to discover quick commands and open tools; provider actions require explicit submission or confirmation. Set a persistent conversation goal, request supported native code reviews, and get actionable error messages. Steer a compatible Codex turn, queue messages or interrupt and continue without duplicating runs. Queued requests retain their settings.
- **Activity Center.** See which conversations are working, waiting for a decision, queued or finished from the sidebar. Open the relevant conversation or stop its run. Workbench shows tasks, dependencies, progress revisions and subagents when reported by the provider; it never invents percentages or final states.
- **Smoother, still Duovra.** Graphite Glass, Domino V2, the official accent, Aura and Flujo retain their identity. Composer menus open in 150 ms and close in 100 ms, with stable outgoing content, immediately disabled interaction and reduced-motion support. Window restoration, narrow-window navigation and coordination between composer and panels are more reliable.
- **Compatibility and upgrading.** Codex planning uses an experimental capability; Claude Code may change models in certain planning configurations and does not support real steering through the integrated transport. Some Claude commands remain unverified; tasks and subagents depend on the provider, and Codex progress was tested with fixtures. Duovra goals are persistent memory, not autonomous turns. See [compatibility](docs/compatibility.md). Upgrading from 1.0.10 uses additive profile migrations; back up your data and, once the signed version is published, update through Settings or extract the full portable ZIP.

## 1.0.10

### Español

- **Apoyar Duovra.** Nuevo botón con un corazón en la parte inferior de la barra lateral, encima de Ajustes (solo el icono, con descripción, cuando la barra está contraída). Abre en el navegador predeterminado el apartado de apoyo de la web oficial en el idioma de la aplicación. Duovra no procesa pagos, no muestra recordatorios ni comprueba aportaciones: el apoyo es voluntario y todas las funciones siguen siendo gratuitas.
- **Web oficial.** Nueva sección de apoyo con Ko-fi (PayPal), Giveth (criptomonedas) y la opción gratuita de dar una estrella en GitHub.
- **Actualización desde 1.0.9.** En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Support Duovra.** A new heart button at the bottom of the sidebar, above Settings (icon only, with a tooltip, when the sidebar is collapsed). It opens the support section of the official website in your default browser, in the app's language. Duovra does not process payments, show reminders or check contributions: support is voluntary and every feature stays free.
- **Official website.** A new support section with Ko-fi (PayPal), Giveth (cryptocurrency) and the free option of starring the project on GitHub.
- **Updating from 1.0.9.** Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.9

### Español

- **Git Worktrees.** Crea o importa worktrees reales de Git desde la barra lateral y trabaja en varias ramas del mismo repositorio en paralelo. Cada conversación pertenece a un espacio (el directorio principal o un worktree): Claude Code, Codex, los adjuntos, Workbench y la cola trabajan siempre en ese directorio. La eliminación es segura: Duovra retira el worktree, borra la carpeta o la rama como acciones separadas y lo impide si hay cambios sin commit, archivos ignorados que no se pueden regenerar (como `.env`), ejecuciones activas o commits exclusivos. Duovra no hace commit, merge ni push por ti.
- **Live Preview.** Un navegador integrado en Workbench para la aplicación web del espacio activo: inspector visual de elementos, capturas del área visible o de un elemento, consola, red, tamaños de pantalla con emulación táctil y gestión del servidor de desarrollo. Lo que eliges (un elemento, una captura, un error de consola o una petición fallida) llega al compositor como contexto para Claude Code o Codex. Se puede ampliar o abrir en una ventana independiente.
- **Aislamiento de Live Preview.** La página se carga en una WebView separada con perfil InPrivate y sin acceso a los comandos de Duovra. Los sitios externos, las ventanas nuevas, las descargas y los permisos del navegador requieren confirmación. La red no registra cabeceras, cookies ni cuerpos, y el contexto que recibe el agente se sanea y se marca como datos, no como instrucciones.
- **Conversaciones provisionales.** «Nueva conversación» ya no acumula chats vacíos: el chat aparece en la barra lateral al usarlo y se descarta si lo abandonas sin contenido. Los borradores y adjuntos de cada conversación se conservan al cambiar de chat o reiniciar.
- **Compositor rediseñado.** Agente, modelo, razonamiento y permisos en una sola fila, un selector compacto de velocidad y un botón multifunción que envía, cancela o encola según el momento. La intervención en Codex pasa a `Alt+Enter`.
- **Permisos rápidos.** Ajusta los permisos de Claude Code y de Codex por conversación y por agente desde el compositor. Reducir protecciones pide confirmación.
- **Barra superior con cápsula central.** Muestra el proyecto, el worktree y la conversación activos, con acceso compacto a Workbench.
- **Workbench más estable.** Las pestañas se adaptan al ancho disponible y se corrigen errores de estabilidad de Workbench y Live Preview.
- **Actualización desde 1.0.8.** En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Git Worktrees.** Create or import real Git worktrees from the sidebar and work on several branches of the same repository in parallel. Each conversation belongs to one space (the main folder or a worktree): Claude Code, Codex, attachments, Workbench and the queue always work in that folder. Removal is safe: Duovra retires the worktree, deletes the folder or deletes the branch as separate actions, and blocks them when there are uncommitted changes, ignored files that cannot be regenerated (such as `.env`), active runs or commits found on no other branch or remote. Duovra never commits, merges or pushes for you.
- **Live Preview.** A browser built into Workbench for the active space's web app: visual element inspector, captures of the visible area or of an element, console, network, screen sizes with touch emulation and development server management. What you pick (an element, a capture, a console error or a failed request) reaches the composer as context for Claude Code or Codex. It can be expanded or opened in its own window.
- **Live Preview isolation.** The page loads in a separate WebView with an InPrivate profile and no access to Duovra's commands. External sites, new windows, downloads and browser permissions require confirmation. The network view never records headers, cookies or bodies, and the context sent to the agent is sanitized and marked as data, not instructions.
- **Provisional conversations.** New conversation no longer piles up empty chats: a chat appears in the sidebar once you use it and is discarded if you leave it empty. Each conversation keeps its draft and attachments when you switch chats or restart.
- **Redesigned composer.** Agent, model, reasoning and permissions in a single row, a compact speed picker and one multi-purpose button that sends, cancels or queues depending on the moment. Steering a Codex turn now uses `Alt+Enter`.
- **Quick permissions.** Adjust Claude Code and Codex permissions per conversation and per agent from the composer. Lowering protections asks for confirmation.
- **Top bar with a central capsule.** Shows the active project, worktree and conversation, with compact access to Workbench.
- **A steadier Workbench.** Tabs adapt to the available width, and stability issues in Workbench and Live Preview are fixed.
- **Updating from 1.0.8.** Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.8

### Español

- Las respuestas en curso actualizan el turno activo sin volver a renderizar el historial. El Markdown largo se procesa en intervalos breves y el resaltado de código se aplica al cerrarse cada bloque.
- Los fondos animados se pausan al minimizar la ventana o tras un periodo de inactividad. Duovra Original redibuja solo los puntos que cambian. Aura y Flujo reutilizan el dibujo vectorial de las poses fijas.
- Workbench consulta los archivos y cambios de Git al abrir sus pestañas. Ajustes y los catálogos de modelos se cargan cuando se necesitan.

### English

- Streaming responses update the active turn without re-rendering the chat history. Long Markdown updates are processed in short batches, and code highlighting is applied when each block closes.
- Animated backgrounds pause when the window is minimized or after a period of inactivity. Duovra Original redraws only the dots that change. Aura and Flujo reuse vector artwork for static poses.
- Workbench queries files and Git changes when their tabs open. Settings and model catalogs load as needed.

## 1.0.7

### Español

- **Mascotas 2.0.** Aura (Claude Code) y Flujo (Codex) sustituyen a las mascotas anteriores. Son personajes de contorno vivo que respiran, parpadean, miran alrededor, siguen el cursor y reaccionan al acercarlo o al hacer clic. Aura lleva una chispa que flota sobre su cabeza; Flujo, un giroscopio que gira más rápido cuando ejecuta comandos.
- **Reaccionan a lo que pasa de verdad.** Cambian de gesto al pensar, leer archivos, editar, ejecutar comandos, escribir la respuesta, terminar o fallar, siempre a partir de los eventos reales del turno. Un permiso pendiente o un error siempre se distinguen: ninguna reacción al cursor los tapa.
- **Más protagonismo.** En una conversación vacía la mascota preside el centro. Al enviar el primer mensaje viaja a su escenario, a la derecha del compositor, y cuenta lo que hace en un bocadillo (por ejemplo, el archivo que está leyendo). Si no hay sitio, por ejemplo con Workbench abierto, se posa en el borde del compositor. Mientras escribes, te escucha.
- **Ligeras.** Una sola animación viva por conversación, sin trabajo de React por fotograma; se detiene fuera de pantalla, sin foco o con Ajustes abierto. Respeta **Animaciones de las mascotas**, la intensidad reducida y el movimiento reducido de Windows. Los iconos pequeños usan una pose fija.
- **Actualización desde 1.0.6.** En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Mascots 2.0.** Aura (Claude Code) and Flujo (Codex) replace the previous mascots. They are living-outline characters that breathe, blink, look around, follow the cursor and react when it comes close or when you click. Aura has a spark floating above its head; Flujo has a gyroscope that spins faster while it runs commands.
- **They react to what really happens.** Their expression changes while thinking, reading files, editing, running commands, writing the answer, finishing or failing, always from the turn's real events. A pending permission or an error always stands out: no cursor reaction hides them.
- **More presence.** In an empty conversation the mascot takes the centre. When you send the first message it travels to its stage, to the right of the composer, and tells you what it is doing in a speech bubble (for example, the file it is reading). When there is no room, such as with Workbench open, it perches on the composer's edge. While you type, it listens.
- **Lightweight.** A single live animation per conversation, with no per-frame React work; it stops off-screen, when the window loses focus or while Settings is open. It respects **Mascot animations**, reduced intensity and Windows reduced motion. Small icons use a fixed pose.
- **Updating from 1.0.6.** Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.6

### Español

- **Workbench renovado.** Las pestañas Actividad, Archivos y Cambios forman un control segmentado con una pastilla que se desliza a la activa. Cambios muestra cuántos archivos tocó el último turno.
- **Cambios con el diff integrado.** La pestaña lista los archivos del último turno y muestra debajo el diff del seleccionado, con números de línea y las líneas añadidas y eliminadas. Se puede abrir en una pestaña propia.
- **Actividad más visual.** Muestra solo el último turno de la conversación activa, sin selector de turnos: una tarjeta con el agente, el estado, la hora, la duración, las operaciones y las incidencias; una barra que reparte el trabajo por tipo (comandos, lecturas, búsquedas, ediciones); los archivos cambiados con su balance de líneas; y una línea de tiempo con las duraciones y las flechas alineadas.
- **Archivos** muestra la ruta del proyecto bajo el título.
- **Actualización desde 1.0.5.** En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Renewed Workbench.** The Activity, Files and Changes tabs form a segmented control with a pill that slides to the active one. Changes shows how many files the latest turn touched.
- **Changes with an inline diff.** The tab lists the files from the latest turn and shows the selected file's diff below, with line numbers and the added and removed lines. It can be opened in its own tab.
- **A more visual Activity.** It shows only the latest turn of the active conversation, with no turn picker: a card with the agent, status, start time, duration, operations and issues; a bar that splits the work by type (commands, reads, searches, edits); the changed files with their line balance; and a timeline with durations and arrows aligned.
- **Files** shows the project path under its title.
- **Updating from 1.0.5.** Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.5

### Español

- **Fondo Duovra Original renovado.** Los puntos luminosos del horizonte se dibujan nítidos, redondos y a la resolución real de la pantalla, con más brillo y profundidad. Mantienen su definición en todas las fases del chat, también mientras el agente trabaja. El fondo ya no reacciona al ratón.
- **El color de acento llega a todos los fondos.** Los patrones, Ondas, Partículas, Ambiental y Minimalista toman el color de acento elegido en Ajustes. Mientras un agente trabaja, los fondos que reaccionan pasan a su color. Mono, los colores personalizados y las imágenes conservan los suyos. Las miniaturas de la galería muestran el color elegido.
- **Selector de color desplegable.** El color de acento se elige en un único desplegable con muestra y nombre de cada color. Se puede usar con el teclado.
- **Actualización desde 1.0.4.** En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Renewed Duovra Original background.** The points of light on the horizon are drawn sharp, round and at the screen's real resolution, with more brightness and depth. They keep their definition in every phase of the chat, including while the agent works. The background no longer reacts to the mouse.
- **The accent color reaches every background.** Patterns, Waves, Particles, Ambient and Minimal take the accent color chosen in Settings. While an agent works, the backgrounds that react switch to its color. Mono, custom colors and images keep their own. Gallery thumbnails show the chosen color.
- **Color dropdown.** The accent color is chosen from a single dropdown that shows each color's swatch and name. It works with the keyboard.
- **Updating from 1.0.4.** Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.4

### Español

- **Conversación más clara.** Los mensajes de progreso que escriben Claude Code y Codex aparecen directamente en el chat. Los comandos, las lecturas, los cambios de archivos y las herramientas se agrupan entre esos mensajes en desplegables compactos («3 archivos consultados», «2 archivos modificados · 1 comando ejecutado»), en el orden real. Las conversaciones guardadas se muestran igual.
- **Copiar respuesta.** Un icono bajo cada respuesta, a la izquierda, copia solo la respuesta final con su Markdown y su código.
- **Un único botón en el compositor.** Envía el mensaje, cancela la ejecución si el compositor está vacío o añade el borrador a la cola mientras el agente trabaja. Enter nunca cancela y un doble clic no envía ni encola dos veces.
- **Actualización desde 1.0.3.** En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Clearer conversation.** Progress messages written by Claude Code and Codex now appear directly in the chat. Commands, file reads, file changes and tools are grouped between those messages in compact sections ("3 files read", "2 files changed · 1 command run"), in their real order. Saved conversations display the same way.
- **Copy response.** An icon below each response, on the left, copies only the final response with its Markdown and code.
- **One composer button.** It sends the message, cancels the run when the composer is empty or adds the draft to the queue while the agent works. Enter never cancels and a double click never sends or queues twice.
- **Updating from 1.0.3.** Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.3

### Español

- **Graphite Glass.** La conversación, el compositor, los paneles, Workbench y Ajustes adoptan superficies negras y grafito con acentos en verde lima. Los estados y controles comparten el mismo lenguaje visual.
- **Identidad Dominó.** El nuevo logo V2 aparece en la aplicación y en los iconos del ejecutable, el instalador y los accesos directos de Windows.
- **Interfaz en español e inglés.** Duovra sigue inicialmente el idioma de Windows. Puedes cambiarlo en Ajustes sin reiniciar y la elección se conserva. Las fechas, los números y los avisos se adaptan al idioma.
- **Correcciones de localización.** Se traducen mensajes adicionales del actualizador, los avisos, Workbench y la cola, incluidos mensajes con datos de contexto.
- **Actualización desde 1.0.2.** El instalador reutiliza el perfil de Windows. En una instalación existente, busca la actualización firmada en Ajustes. Si usas el ZIP portátil, descarga y extrae el nuevo ZIP.

### English

- **Graphite Glass.** The conversation, composer, panels, Workbench and Settings now use black and graphite surfaces with lime accents. Controls and states share a consistent appearance.
- **Domino identity.** The new V2 logo appears in the app and in the icons for the executable, installer and Windows shortcuts.
- **Spanish and English interface.** Duovra initially follows the Windows language. Change it in Settings without restarting and Duovra remembers your choice. Dates, numbers and notifications follow the selected language.
- **Localization fixes.** Additional messages from the updater, notifications, Workbench and the queue are translated, including messages with contextual details.
- **Updating from 1.0.2.** The installer reuses the Windows profile. Check Settings for the signed update in an existing installation. If you use the portable ZIP, download and extract the new ZIP.

## 1.0.2

- **Exportar conversación.** Desde el menú de cada conversación de la barra lateral guardas un archivo Markdown con el título, la fecha de cada mensaje, las respuestas completas de Claude Code y Codex, su agente y modelo cuando se conocen, los bloques de código y las referencias a archivos adjuntos. Se lee de los datos guardados y la exportación es local.
- **Notificaciones de Windows.** Recibes un aviso del sistema cuando un agente termina, falla o necesita tu autorización mientras miras otra conversación. Pulsar el aviso abre esa conversación. Puedes desactivarlas en Ajustes → Actualizaciones y avisos. Los avisos no muestran prompts ni respuestas.
- **Copias de seguridad.** En Ajustes → Datos y diagnóstico puedes crear un archivo `.duovra` con proyectos, conversaciones, mensajes, borradores, preferencias y fondos personalizados, y restaurarlo después de validarlo y confirmarlo. Duovra guarda antes una copia del estado actual y se reinicia para aplicar la restauración. Las carpetas de código y las credenciales de Claude Code y Codex no se incluyen.

## 1.0.1

- Envía reportes de errores desde Duovra con consentimiento explícito y una captura opcional. El texto se registra en un repositorio privado y las capturas se guardan en almacenamiento privado.
- Activa las actualizaciones firmadas desde GitHub Releases. Puedes ver las notas y confirmar la instalación. Duovra espera a que terminen las tareas activas antes de instalar.
- Si usas Duovra 1.0.0, descarga e instala 1.0.1 manualmente desde GitHub Releases. El instalador conserva el mismo perfil de Windows. Las futuras actualizaciones se podrán instalar desde Duovra.

## 1.0.0

**Duovra — First Stable Release**

- Switch between Claude Code and OpenAI Codex in the same conversation, with a per-message model and reasoning selector, streamed activity and inline permissions.
- Queue work while a turn runs, review interrupted tasks after restarting and steer supported Codex turns.
- Use Workbench for project files, Git changes and diffs, static HTML and SVG previews, Mermaid and supported widgets.
- Customize background patterns and presets or import a local image. Hybrid mascots react to the state of each turn.
- Install on Windows x64 with NSIS or extract the portable ZIP. Both packages share the existing Duovra prerelease profile. Older SQLite schemas receive a backup before migration.
- The 1.0.0 downloads are unsigned and use manual updates through GitHub Releases.

## 0.6.0

**Duovra 0.6.0.** Nueva dirección visual de superficies oscuras estables, conversación central y Workbench bajo demanda.

- **Campo de luz.** Campo dither localizado con reacciones a la actividad de los agentes, pausa entre eventos, fallback a Canvas 2D y opción de apagarlo.
- **Conversación.** Autoría visible en hilos compartidos, actividad agrupada y permisos diferenciados por proveedor. Archivos, diffs y salidas se consultan en Workbench.
- **Compositor.** Selección manual de agente, catálogo por proveedor y niveles de razonamiento en un control segmentado.
- **Mascotas.** Expressive Studio cerca del compositor y Minimal Vector en cabeceras, lista y selector.
- **Apertura.** Logotipo original de Duovra, textura de puntos y entrada breve con opción de omitirla.
- **Superficies.** Se retiran las lentes SVG, el material refractivo, los fondos anteriores y los ajustes ópticos. El matiz, la densidad, la escala y el contraste se aplican al sistema visual de Duovra.
- **Workbench.** Explorador, cambios Git staged y unstaged, diffs del turno, búsqueda local y global, paleta de comandos, referencias `@` y acciones `/`.
- **Cola por conversación.** Captura la cuenta, el modelo y el esfuerzo. Tras un cierre inesperado, los encargos se revisan antes de reanudar. Los turnos compatibles de Codex admiten Steer.
- **Actividad y vistas.** Planes, subagentes, contexto y estadísticas por turno. Workbench admite HTML y SVG aislados, diagramas Mermaid y widgets declarativos con controles locales.
- **Actualización desde 0.5.1.** Se guarda un respaldo de SQLite antes de migrar. Se endurece la asociación de los permisos de Codex con su turno y se estabilizan el guardado de borradores y las referencias durante la búsqueda.

## 0.5.1

**Duovra 0.5.1 — Dark Liquid Glass + Dot Matrix Flow.** A visual release on top of the 0.5.0 performance work: a new background that answers your clicks, glass that really refracts what is behind it, and a configurable accent hue.

- **Dot Matrix Flow background (default for new installs).** A dark, regular matrix of small white dots that stays still at rest (nothing is drawn). Each click sends a wave in your accent hue: it opens from a small burst into a ring, expands, curls into ribbons and arcs, pushes the dots aside and fades, leaving a soft grey halftone wake. Several clicks overlap naturally. Moving the mouse does not create waves or trails. Updating from 0.5.0 keeps Aurora; you can switch in *Settings → Appearance → Background*.
- **Optical Liquid Glass.** The sidebar, composer, context panel, settings and selection pills are now drawn by the background renderer itself: their curved edges bend and compress the dots behind them, with light dispersion on the rim, Fresnel reflections that pick up nearby waves, a specular highlight that leans toward the cursor and a soft contact shadow. Inside, the glass is clear and dark, so the background stays visible but crisp and quiet behind the text. Moving pills stretch like a liquid while they travel. Menus and dialogs refract what is behind them with an SVG displacement lens. Works with both Dot Matrix Flow and Aurora.
- **Accent hue.** Cold white, Soft cyan (default), Ice blue, Soft violet, Lavender or Mint. It tints the click waves, glass highlights, your message bubble, selections, pills, switches, focus rings and the send button. Reading text, code, diffs and agent colours do not change.
- **Settings.** *Appearance* gains *Background* (Dot Matrix Flow / Aurora), *Click wave* (Subtle / Medium / Vivid), *Interactive background* and *Accent hue*. With reduced motion or the interactive background off, Dot Matrix Flow shows a still image.
- **Dependencies.** Vaso is no longer used: the composer's refraction is now part of the shared glass optics.

Performance figures for 0.5.1 are preliminary (few runs on one machine): see [docs/performance.md](https://github.com/yagues1/duovra/blob/main/docs/performance.md#051-dot-matrix-flow-y-liquid-glass-óptico-mediciones-preliminares).

Updates from 0.5.0 install automatically from the signed channel, with the installer's basic interface.

## 0.5.0

**Duovra 0.5.0 — Performance Update.** A performance release: every feature, the layout and the approved 0.4.0 look stay the same, while streaming, the aurora and the glass cost less.

- **Smoother streaming.** Only the active answer follows each streamed token; the history is a memoized list, and the composer, sidebar and conversation rows subscribe only to the values they show. With *Full* intensity, frames above 50 ms while streaming dropped from 8.5 to 0 (median) and the frame p99 from 53 ms to 19 ms.
- **Less GPU for the aurora.** The noise terms that depend only on the horizontal position and time are computed once per column in a small floating-point texture instead of for every pixel, with pixel-identical output (verified in WebGL 2 and WebGL 1). Without renderable float textures the aurora keeps the per-pixel path. GPU use is 8–12 points lower than in 0.4.0 at idle, while scrolling and while streaming in *Balanced*.
- **Cheaper light sampling.** Ambient light for the glass is read back asynchronously (PBO + fence in WebGL 2), and the CSS light variables are only written when they change.
- **Background recovers after GPU resets.** If Windows or the driver resets the WebGL context, the aurora now rebuilds its resources and keeps animating instead of leaving a black background.
- **Lighter typing and storage.** Drafts are kept in memory and saved after a short pause, so typing no longer re-renders the app; database and file commands no longer block the main thread. Repeated code blocks reuse their syntax highlighting from a bounded cache.
- **Background and glass decoupled.** The background renderer and the Liquid Glass material now meet through a small contract (`src/lib/background.ts`), so other backgrounds can be added later. Aurora 2.0 is unchanged.

Measured in WebView2 release builds on one machine against 0.4.0, with simulated agents: see [docs/performance.md](https://github.com/yagues1/duovra/blob/main/docs/performance.md).

Updates from 0.3.x and 0.4.0 install automatically from the signed channel, with the installer's basic interface.

## 0.4.0

**Duovra 0.4.0 — Visual Experience.** A visual release: the layout, navigation and every feature of 0.3.1 stay exactly the same, while the materials, light and motion of the whole app are rebuilt.

- **Liquid Glass 2.0.** One material system in three levels. Premium glass for the sidebar, composer, contextual panel, settings, menus and dialogs; interactive glass for buttons, pills, selectors, switches and segmented controls; reading glass for messages, code, diffs and terminal output. Fresnel rims, specular highlights, a visible bevel and soft caustics.
- **Real refraction.** Besides the composer lens, the sidebar, contextual panel and settings now have optical edges: the background visibly bends along their borders, like thick glass. It is drawn by the aurora shader itself, with no extra SVG filters, and follows the *Glass refraction* setting.
- **Glass that reacts to its surroundings.** Rims, caustics and controls take the tint of the light behind each surface, sampled from the background a few times per second.
- **Aurora 2.0.** A more cinematic background with real depth: a slow, distant nebula, folded light curtains shaded by their slope, an electric-blue veil and two silk-like light sheets, with slow colour drift and a very subtle response to the cursor. The reading column behind the conversation stays calm and comfortable.
- **Smoother motion.** Shared spring animations for agent switching, conversation and settings selection, panel tabs and segmented controls. Transitions are interruptible and never scale text.
- **Polished screens.** Refined title bar, buttons and inputs, sidebar hover and selection, chat bubbles, code blocks and changed-files cards, a reading plate under code and diffs in the side panel with calmer diff colours, settings navigation, cards, separators and switches, dialogs and empty states.
- **Refined identity.** The Duovra mark keeps its two glass shapes and gains a glass rim and an inner caustic, with regenerated app icons. Empty states show it on a glass tile.
- **Performance.** Measured in WebView2 against 0.3.1 on the same machine: identical idle frame rate and comparable frame rates while interacting. Optical edges read their geometry from a cache instead of every frame. *Reduced* intensity, the refraction switch and Windows' reduced-motion and transparency preferences still turn the heavier effects off, and *Automatic* lowers the intensity if performance drops.
- **Fix.** The "jump to end" button no longer appears in an empty conversation after leaving a long one.

Updates from 0.3.x install automatically from the signed channel, with the installer's basic interface.

## 0.3.1

- **Stable model picker.** The model menu no longer morphs from the button. It opens and closes with a short fade and slide, never distorts text, keeps its position and height, and works reliably when opened and closed quickly or right after switching between Claude Code and Codex.
- **Liquid Glass dropdowns.** Every settings dropdown and the report category use a new glass Select (built on Radix Select) instead of the operating system menu: keyboard navigation, focus return, collision handling and scrolling included.
- **Liquid Glass sliders.** Appearance sliders use a new glass Slider (built on Radix Slider) with mouse, touch and keyboard support. Dragging previews the change live and saves once on release.
- **Redesigned bug report form.** Compact layout with a fixed header and actions, discreet version and platform, custom attachment area, styled consent, sending indicator, confirmation and error states. It fits small windows without horizontal scrolling.
- **Calmer aurora.** Highlight peaks are compressed, light filaments fade across the reading column and a soft shade sits behind conversations and the welcome screen. Movement, palette and all aurora settings still apply.
- **Cleaner composer.** The keyboard hints next to Send are gone; Enter and Shift+Enter (or Ctrl+Enter) work as before.
- **Updater.** Windows updates keep the installer's basic interface (`basicUi`), which avoided the Microsoft Defender block seen with the passive mode.

## 0.3.0

- **Redesigned Settings.** Opening Settings collapses the project sidebar into a compact icon rail, shows a grouped category list and gives the content the rest of the window. Returning to the chat restores the sidebar as it was. At 760 × 520 the categories become a scrollable strip.
- **Much more personalisation.** Liquid Glass opacity, reflections, compositor refraction and high-contrast material; aurora on/off, palette (Duovra, Glaciar, Nebulosa, Abisal), brightness and speed; density, text size (WebView zoom, capped so the window stays usable), conversation width and code size; Enter or Ctrl+Enter to send; start-up screen and conversation restore. Everything applies instantly and persists.
- **New update experience.** A discreet sidebar indicator opens the release notes. "Update now" shows a full-screen Liquid Glass progress screen with real byte progress, signature verification, a safe wait for running agents and saved drafts, then hands over to the Windows installer, which shows its progress and reopens Duovra. On reopening, Duovra confirms the installed version.
- **Production update channel.** Builds now trust the permanent Duovra signing key and read signed releases from GitHub Releases over HTTPS.
- **In-app bug reports.** The report form no longer opens GitHub or a browser. It shows exactly what will be sent, keeps the draft across restarts and retries, and sends over HTTPS to the Duovra report service (private intake repository). Builds without the service configured say so instead of pretending to send.
- **Task notifications.** Optional in-app notice and taskbar highlight when an agent finishes in the background.
- **Installer.** NSIS installer in Spanish, with the desktop shortcut option on the finish page; updates keep existing shortcuts.

## 0.2.0

- **Duovra.** Duovra introduces its own logo and Windows icon. Existing projects, conversations, drafts and settings keep working: the internal application identifier and data folder are unchanged.
- **Dynamic aurora background.** A WebGL aurora replaces the static background. It runs at a capped frame rate, pauses when the window is hidden and renders one still frame in reduced intensity or with reduced motion.
- **Liquid Glass across the app.** Settings navigation and cards, project and change cards, and approval requests now share the glass material, with specular rims and depth.
- **Settings layout fix.** Content no longer scrolls past the bottom edge of the settings panel. The glass shell stays fixed and only its content scrolls. Wide tables scroll horizontally.
- **Agent identity.** Claude Code and Codex use consistent glass badges with neutral glyphs and text names. Third-party logos were removed.
- **Open source.** MIT license, contribution guide, security policy, issue templates and CI for pull requests.

## 0.1.1

- Reportes de errores desde la barra lateral, con vista previa de la captura y consentimiento cuando hay un servicio configurado.
- Actualizaciones de Windows verificadas con Tauri. La instalación se inicia desde la aplicación y espera a que terminen las tareas de los agentes.
- Identificación de Claude Code y Codex en el selector, los mensajes y Ajustes.
- Compilación Windows en GitHub Actions y preparación manual de versiones firmadas.

## 0.1.0

- Primera versión funcional de escritorio con historial local y selector de agente y modelo por mensaje.
