import { TTL_SECONDS, type Post, type RoomSlug, type Thread } from "./types";
import { extractCitationIds } from "./lib/text";

/**
 * Semilla editorial de la demo local. No viene de la API: se construye en
 * memoria con marcas de tiempo relativas al instante de abrir la pestaña.
 * Cada post caduca a las 24 h de su creación y nunca sobrevive a su hilo.
 */

export const SEED_BASE_ID = 4100;

interface SeedReply {
  ago: number;
  body: string;
}

interface SeedThread {
  key: string;
  room: RoomSlug;
  title: string;
  ago: number;
  body: string;
  replies: SeedReply[];
}

const SEED_THREADS: SeedThread[] = [
  {
    key: "r3",
    room: "random",
    title: "Frase de tres palabras que te persigue",
    ago: 83_520,
    body: "No tiene que ser profunda. Tiene que ser esa que se te quedó pegada desde una conversación que ya ni recuerdas. Empiezo: «tú siempre igual».",
    replies: [
      {
        ago: 82_000,
        body: "«No era para tanto». Me la dijeron a los 19 y todavía hago cuentas antes de contar cualquier cosa.",
      },
      {
        ago: 80_100,
        body: "«Ya veremos qué pasa». Mi padre. Llevo doce años respondiendo lo mismo y él sigue diciéndolo igual.",
      },
      {
        ago: 79_000,
        body: "«Cuidado con las expectativas». La profe de la que más aprendí fue la que menos me quiso.",
      },
    ],
  },
  {
    key: "d3",
    room: "desahogo",
    title: "Mi abuela me dejó una nota dentro de un libro y la encontré ayer",
    ago: 74_400,
    body: "Lo abrí para no dar explicaciones. «Si estás leyendo esto, es que ya no estoy para explicártelo. No dejes la sopa en el fuego». Llevo tres horas con el libro abierto en la misma página.",
    replies: [
      {
        ago: 70_600,
        body: "{{d3}} Esa mujer sabía exactamente lo que hacía. La gente que te quiere de verdad sigue educando después de irse.",
      },
      {
        ago: 66_400,
        body: "{{d3.1}} No sé si llamarlo azar, pero el libro te esperó dos años en la estantería. Yo no lo terminaría nunca.",
      },
      {
        ago: 61_200,
        body: "Mi abuelo hacía algo parecido: dejaba crucigramas a medias para que alguien los acabara. Ojalá esa nota no sea la última que te deje, aunque ahora lo parezca.",
      },
    ],
  },
  {
    key: "q2",
    room: "dudas",
    title: "¿Las personas cambian o solo se quedan sin energía para fingir?",
    ago: 51_600,
    body: "Me peleo con esta idea desde hace semanas. No sé si la gente madura de verdad o si lo que llamamos madurar es cansarse de sostener un personaje.",
    replies: [
      {
        ago: 48_000,
        body: "Todo el mundo cambia. Lo que pasa es que nuestro recuerdo de quiénes eran se actualiza fatal.",
      },
      {
        ago: 43_200,
        body: "Las dos cosas. Hay cambios que son pura pereza disfrazada de paz, y hay paz que parece rendición. La diferencia se nota a los dos años.",
      },
      {
        ago: 38_400,
        body: "{{q2.1}} Me quedé con lo de que el recuerdo se actualiza fatal. Creo que a la gente le exigimos ser la foto que tenemos en la cabeza.",
      },
    ],
  },
  {
    key: "i3",
    room: "ideas",
    title: "Archivo público de cosas que decidimos no enviar",
    ago: 46_800,
    body: "Todos tenemos una carpeta de borradores: la carta al ex, la renuncia de las 3 a.m., el mensaje que arreglaba una amistad. Propongo un lugar donde solo viva lo que jamás enviamos. Sin nombres, se borra a las 24 h y nadie puede responder con consejos. ¿Es un archivo o un cementerio?",
    replies: [
      {
        ago: 43_500,
        body: "Cementerio con luz favorable. Yo lo visitaría cada noche y no escribiría nada.",
      },
      {
        ago: 40_500,
        body: "{{i3}} «Nadie puede responder con consejos» es la parte que lo salva. Toda la gracia está en que nadie te diga que lo mandes.",
      },
    ],
  },
  {
    key: "d5",
    room: "desahogo",
    title: "Hoy renuncié y no siento alivio, siento vértigo",
    ago: 39_600,
    body: "Siete años en el mismo sitio. En la foto de despedida salgo sonriendo y todo el mundo me abraza. Llego a casa y lo primero que hago es buscar a qué hora abre la panadería. No sé quién soy cuando no estoy cansado.",
    replies: [
      {
        ago: 36_900,
        body: "El vértigo es buena señal. El alivio es lo que diste por hecho.",
      },
      {
        ago: 34_200,
        body: "{{d5.1}} Llevo media hora usando tu frase. Es exactamente eso: el cuerpo esperando la siguiente tarea.",
      },
      {
        ago: 31_500,
        body: "Siete años son muchos. Deja que la panadería sea lo primero. Las decisiones grandes se digieren desayunando.",
      },
      {
        ago: 27_000,
        body: "{{d5}} A mí me pasó al salir de un sitio donde me querían y no me cuidaban. Tardé tres semanas en dormir sin alarma. La versión de ti que no está cansada existe.",
      },
    ],
  },
  {
    key: "q3",
    room: "dudas",
    title: "¿Se puede echar de menos a alguien que ya no te cae bien?",
    ago: 34_200,
    body: "Me di cuenta ayer. Vi una foto suya y sentí una nostalgia enorme. Después hablé diez minutos con la persona real y solo quería colgar. No entiendo cómo esos dos sentimientos caben en la misma persona.",
    replies: [
      {
        ago: 31_000,
        body: "Echas de menos una versión de esa persona que solo existe en tu memoria. No es ella. Es tu película.",
      },
      {
        ago: 27_900,
        body: "{{q3.1}} Y encima la película es buena. La realidad rara vez está a la altura de su tráiler.",
      },
      {
        ago: 24_000,
        body: "Sí. Lo que extraño es una época, no a la persona. Ya no sé si me caía mal o si me caía mal lo que yo era con ella.",
      },
    ],
  },
  {
    key: "r2",
    room: "random",
    title: "Confiesa una mentira pequeña que sigues manteniendo",
    ago: 30_000,
    body: "Sin crímenes, sin estafas. Esas mentiras absurdas que ya no puedes desmentir sin quedar peor. Empiezo: dije que sabía tocar la flauta dulce. No sé.",
    replies: [
      {
        ago: 28_000,
        body: "Dije que mis padres tenían un perro para no admitir que le tenía miedo al perro de mi prima.",
      },
      {
        ago: 25_800,
        body: "{{r2.1}} Eso es un perro, no un trauma. Yo dije que había leído Cien años de soledad y solo vi la serie.",
      },
      {
        ago: 23_400,
        body: "Que sé hacer paella. Llevo tres años invitando a gente a mi casa a la que nunca le he puesto una paella.",
      },
      {
        ago: 20_000,
        body: "{{r2}} Tranquilo, lo de la flauta dulce se perdona. Lo de la paella es una deuda social.",
      },
      {
        ago: 17_100,
        body: "Una vez dije que mi color favorito era el verde. Ahora todo el mundo me regala cosas verdes. No me gusta el verde. Ayuda.",
      },
    ],
  },
  {
    key: "i2",
    room: "ideas",
    title: "¿Y si cada mensaje pesara menos a medida que se acerca su borrado?",
    ago: 25_200,
    body: "Una interfaz donde las letras se van desenfocando y el texto se vuelve casi transparente en las últimas horas. No para esconderlo, sino para que verlo desaparecer sea parte del mensaje. ¿Es poético o es una tortura? No lo tengo claro.",
    replies: [
      {
        ago: 21_600,
        body: "Poético hasta que intentas leer una receta. Pero como gesto funciona: te obliga a decidir si ya lo leíste o si solo vigilas que no se vaya.",
      },
      {
        ago: 18_000,
        body: "{{i2.1}} Y si lo relees por nostalgia, ya estás escribiendo la despedida. Me gusta.",
      },
      {
        ago: 14_400,
        body: "Tortura. Acabo de imaginar mi móvil lleno de palabras a medio borrar como una boca sin dientes.",
      },
    ],
  },
  {
    key: "d2",
    room: "desahogo",
    title: "Cumplí 30 y no sé cómo se hace para tener amigos a esta edad",
    ago: 21_600,
    body: "No es un hilo triste. Es un hilo práctico. Me mudé de ciudad hace un año, trabajo desde casa y mi único plan social fue un after con gente que hablaba de un proyecto. ¿Dónde se conoce gente a los treinta sin que parezca una entrevista?",
    replies: [
      {
        ago: 19_800,
        body: "Deporte colectivo, coro o taller. Cualquier cosa con horario fijo y gente que te vea mal dos veces por semana.",
      },
      {
        ago: 17_100,
        body: "{{d2.1}} Esto. La amistad adulta no empieza por caerse bien. Empieza por coincidir.",
      },
      {
        ago: 14_400,
        body: "Yo empecé yendo solo a una tertulia de ajedrez. Al mes ya no era «el nuevo». Al año era quien llevaba las sillas.",
      },
      {
        ago: 11_700,
        body: "{{d2}} No sé cómo se hace. Pero si te sirve de algo, acabas de escribirle a un montón de desconocidos y nadie te ha pedido el CV.",
      },
    ],
  },
  {
    key: "q1",
    room: "dudas",
    title: "¿Por qué contamos nuestras desgracias en internet a desconocidos?",
    ago: 18_000,
    body: "Vengo de leer {{d2}} y me quedé dándole vueltas. A la gente que me quiere le cuento la versión resumida. Aquí escribiría hasta el detalle de la hora. ¿Es la distancia, que no hay que mirar a nadie a la cara, o es que nos gusta leernos?",
    replies: [
      {
        ago: 16_200,
        body: "Porque un desconocido no tiene que hacer nada con lo que le cuentas. No te va a llamar, no va a avisar a tu madre, no se va a preocupar. Y eso es un lujo.",
      },
      {
        ago: 14_400,
        body: "{{q1.1}} Y porque aquí no hay que quedar bien. En cuanto alguien te da las gracias por contarlo, ya has ganado algo.",
      },
      {
        ago: 11_700,
        body: "{{q1}} Lo haces para que alguien diga «me pasa». No buscas solución, buscas no ser el único.",
      },
      {
        ago: 9_000,
        body: "Yo lo llamo ensayar el duelo con público prestado. Suena peor de lo que es.",
      },
    ],
  },
  {
    key: "d4",
    room: "desahogo",
    title: "Nadie te enseña a despedirte de una versión de ti",
    ago: 12_000,
    body: "Leí {{d3}} y me quedé con lo de que la gente que te quiere sigue educando después de irse. Y pensé: ¿cómo se certifica que una versión de ti ya murió? No hay funerales para eso. Un día buscas en tu memoria la cara que ponías antes y no está.",
    replies: [
      {
        ago: 10_800,
        body: "No hay funeral, pero hay objetos. Encontré una libreta de cuando tenía veintidós años y no reconocí a la que escribía. Me dio pena y alivio a la vez.",
      },
      {
        ago: 9_000,
        body: "{{d4.1}} Yo lo noto en las canciones. Las mismas que me salvaban el verano pasado ahora me parecen ruido.",
      },
      {
        ago: 7_200,
        body: "{{d4}} Lo llamas despedida y es una mudanza sin camión.",
      },
    ],
  },
  {
    key: "r1",
    room: "random",
    title: "El vecino de arriba arrastra muebles a las 3:17 y ya les he puesto nombre",
    ago: 7_800,
    body: "No es siempre. Solo cuando falta un minuto para que me duerma. He deducido que son dos: Los Trasteros y su ayudante, El Otro Del Coche. ¿Tengo que pedir ayuda o fundar una asociación vecinal?",
    replies: [
      {
        ago: 6_900,
        body: "Ese es un ritual para que el de abajo no duerma. Tú eres la ofrenda.",
      },
      {
        ago: 6_000,
        body: "{{r1}} Has pensado demasiado. Pide perdón por lo que haces, no por lo que oyes.",
      },
      {
        ago: 4_800,
        body: "Los Trasteros acaban de mover el sofá. Lo he oído desde aquí. Tú no estás solo.",
      },
      {
        ago: 3_600,
        body: "{{r1.3}} Eso era El Otro Del Coche. Te equivocaste de piso. Se te está yendo el proyecto.",
      },
    ],
  },
  {
    key: "i1",
    room: "ideas",
    title: "Una app para pedir perdón sin decir quién eres",
    ago: 6_480,
    body: "Propongo un buzón anónimo con fecha de caducidad: escribes lo que debiste decir, lo firmas con un número que solo entenderá quien tenía que entenderlo, y desaparece en 24 h. Inspirado en {{q1}} y en la gente que conoció a {{d2}}. ¿Es una idea o un buzón de sentimientos con temporizador? Me da igual: yo lo usaría.",
    replies: [
      {
        ago: 5_700,
        body: "Me gusta, pero el perdón sin destinatario claro es una carta al mar. Igual por eso funciona.",
      },
      {
        ago: 4_800,
        body: "{{i1}} «Un número que solo entenderá quien tenía que entenderlo» es bonito hasta que se lo manda a la persona equivocada. Falla en un segundo: nadie quiere que su perdón se pierda.",
      },
      {
        ago: 3_600,
        body: "Cierra el círculo: que la otra persona solo pueda leerlo una vez y que al hacerlo se borre para siempre. Perdón con fecha de caducidad, no con acuse de recibo.",
      },
      {
        ago: 2_400,
        body: "{{i1.3}} Y si no lo lees, se borra igual. La oportunidad perdida también es el mensaje.",
      },
    ],
  },
  {
    key: "r4",
    room: "random",
    title: "La taza de la derecha tiene un pato que me mira con desprecio",
    ago: 3_300,
    body: "Trabajo solo desde casa. Esta semana he empezado a contestarle al pato. Ayer le dije «tú no sabes lo que es un KPI». Creo que el teletrabajo me va regulando. ¿Qué objeto tienen a su derecha y qué cara les pone?",
    replies: [
      {
        ago: 2_760,
        body: "Una pila de libros que no voy a leer con un vaso de agua encima. Me mira con superioridad intelectual.",
      },
      {
        ago: 1_800,
        body: "{{r4}} Yo tengo un cactus que se inclina hacia la pared como si le debiera dinero a alguien.",
      },
      {
        ago: 960,
        body: "Mi compañero es un cargador con un cable pelado. Me mira con reproche, como diciendo «algún día». Vivo al límite, sí.",
      },
    ],
  },
  {
    key: "d1",
    room: "desahogo",
    title: "Escribo esto desde el baño de la oficina",
    ago: 2_520,
    body: "Son las 11:42 y llevo diez minutos escondido aquí para que nadie me pregunte si estoy bien. No estoy mal. Estoy vacío, que es distinto. ¿A alguien más le pasa que solo puede llorar en lugares públicos?",
    replies: [
      {
        ago: 2_160,
        body: "Estoy escribiendo desde la escalera de incendios de mi curro. Sí. El baño y la escalera son las dos últimas cabinas telefónicas que quedan en las empresas.",
      },
      {
        ago: 1_740,
        body: "{{d1}} No estás vacío, estás en modo ahorro. Ojalá sea eso.",
      },
      {
        ago: 1_200,
        body: "{{d1.1}} Yo tengo una hora muerta entre dos reuniones y he bajado a la cafetería solo a mirar el móvil. Doce minutos. Me he sentido persona.",
      },
      {
        ago: 540,
        body: "{{d1}} Vengo de leer {{q4}} y esto es justo lo que decía: decírselo a desconocidos es lo único que no me obliga a poner buena cara al volver.",
      },
    ],
  },
  {
    key: "i4",
    room: "ideas",
    title: "Mapa de ruidos de tu ciudad a las 3:17 a. m.",
    ago: 1_560,
    body: "Idea pequeña: un mapa que solo muestra los sonidos de tu ciudad entre las 3 y las 4 a. m. No nombres de calles, no alarmas. Solo «campana», «ascensor», «goteo», «gente que no ha llegado a casa». Como el que escribe desde el baño en {{d1}}, pero con menos tristeza. Los datos se borran al amanecer.",
    replies: [
      {
        ago: 900,
        body: "Suena a una app que usaría una vez y describiría durante años.",
      },
      {
        ago: 300,
        body: "{{i4}} El ascensor de mi edificio a las 3:25 suena como si alguien cerrara una puerta en 1997. Yo la instalo.",
      },
    ],
  },
  {
    key: "q4",
    room: "dudas",
    title: "Si todo se borra, ¿para qué escribimos?",
    ago: 1_320,
    body: "En serio. Si esto muere en 24 horas y no queda copia en ninguna parte, ¿qué cambia que lo diga? Vengo de {{i1}} y de leer a alguien escondido en un baño en {{d1}}, así que ya sé que la respuesta obvia es «para que alguien lo lea ahora». Busco la no obvia.",
    replies: [
      {
        ago: 900,
        body: "Porque el «ahora» es lo único que hay. La permanencia es un invento de los bancos y de las redes sociales. Si escribir te ordena la cabeza, ya pagó su precio.",
      },
      {
        ago: 480,
        body: "{{q4.1}} Y porque lo que se borra no se puede usar en tu contra. La gente es más honesta cuando no está construyendo un expediente de sí misma.",
      },
      {
        ago: 120,
        body: "Para que quede claro que pasó. No todo lo que importa merece un archivo. Algunas cosas solo merecen haber sido dichas a tiempo.\n\nPD: escribí esto citando un hilo >>1044 que ya no existe, y me gusta que la cita apunte al vacío.",
      },
    ],
  },
];

export interface SeedResult {
  threads: Record<number, Thread>;
  /** Último id asignado. Por debajo de esta marca, un id ausente está purgado (410). */
  seqLast: number;
}

interface SeedNode {
  key: string;
  threadKey: string;
  order: number;
  ago: number;
  room: RoomSlug;
  isOp: boolean;
  title?: string;
  body: string;
}

export function buildSeed(nowSeconds: number): SeedResult {
  const nodes: SeedNode[] = [];
  let order = 0;

  for (const thread of SEED_THREADS) {
    nodes.push({
      key: thread.key,
      threadKey: thread.key,
      order: order++,
      ago: thread.ago,
      room: thread.room,
      isOp: true,
      title: thread.title,
      body: thread.body,
    });
    thread.replies.forEach((reply, index) => {
      nodes.push({
        key: `${thread.key}.${index + 1}`,
        threadKey: thread.key,
        order: order++,
        ago: reply.ago,
        room: thread.room,
        isOp: false,
        body: reply.body,
      });
    });
  }

  // Los ids son secuenciales y respetan el orden de creación global.
  const sorted = nodes.slice().sort((a, b) => b.ago - a.ago || a.order - b.order);
  const idByKey = new Map<string, number>();
  sorted.forEach((node, index) => idByKey.set(node.key, SEED_BASE_ID + index));

  const unresolved = new Set<string>();
  const resolveTokens = (body: string): string =>
    body.replace(/\{\{([a-z0-9_.]+)\}\}/gi, (match, key: string) => {
      const id = idByKey.get(key) ?? idByKey.get(key.toLowerCase());
      if (id === undefined) {
        unresolved.add(key);
        return match;
      }
      return `>>${id}`;
    });

  const repliesByThread = new Map<string, SeedNode[]>();
  for (const node of sorted) {
    if (node.isOp) continue;
    const list = repliesByThread.get(node.threadKey) ?? [];
    list.push(node);
    repliesByThread.set(node.threadKey, list);
  }

  const threads: Record<number, Thread> = {};

  for (const seedThread of SEED_THREADS) {
    const threadId = idByKey.get(seedThread.key);
    if (threadId === undefined) continue;

    const createdAt = nowSeconds - seedThread.ago;
    const expiresAt = createdAt + TTL_SECONDS;
    const opBody = resolveTokens(seedThread.body);
    const opCites = extractCitationIds(opBody);
    const opPost: Post = {
      id: threadId,
      thread_id: threadId,
      room: seedThread.room,
      body: opBody,
      created_at: createdAt,
      expires_at: expiresAt,
      is_op: true,
      cites: opCites,
    };

    // Las respuestas siempre nacen después del OP y antes de que el hilo muera.
    const replyNodes = (repliesByThread.get(seedThread.key) ?? [])
      .slice()
      .sort((a, b) => b.ago - a.ago || a.order - b.order);

    const replyPosts: Post[] = replyNodes.flatMap((node) => {
      const id = idByKey.get(node.key);
      if (id === undefined) return [];
      const replyCreatedAt = nowSeconds - node.ago;
      const body = resolveTokens(node.body);
      const post: Post = {
        id,
        thread_id: threadId,
        room: seedThread.room,
        body,
        created_at: replyCreatedAt,
        expires_at: Math.min(replyCreatedAt + TTL_SECONDS, expiresAt),
        is_op: false,
        cites: extractCitationIds(body),
      };
      return [post];
    });

    const posts = [opPost, ...replyPosts];
    threads[threadId] = {
      id: threadId,
      room: seedThread.room,
      title: seedThread.title,
      created_at: createdAt,
      expires_at: expiresAt,
      last_activity_at: Math.max(...posts.map((post) => post.created_at)),
      reply_count: replyPosts.length,
      citations_count: posts.reduce((total, post) => total + post.cites.length, 0),
      posts,
    };
  }

  if (unresolved.size > 0) {
    // Solo puede pasar en desarrollo si se edita la semilla con una clave inexistente.
    console.warn("[¿you? seed] referencias sin resolver:", Array.from(unresolved));
  }

  return { threads, seqLast: SEED_BASE_ID + sorted.length - 1 };
}
