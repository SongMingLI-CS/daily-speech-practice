export type Language = "zh" | "en";
export type Count = 1 | 3 | 5;
export type Section = "today" | "records" | "settings";
export interface Lesson {
  uid: string;
  id?: number;
  date: string;
  title: string;
  language: Language;
  content: string;
  category: string;
  tip: string;
  picture: number;
}

type Entry = [title: string, category: string, content: string, tip: string];

const zh: Entry[] = [
  [
    "山谷里的回声",
    "散文朗读",
    "山谷醒得很慢。第一缕阳光越过山脊时，薄雾还停在松树的枝头。我站在溪水边，朝远处轻轻喊了一声。过了一会儿，山的那一边，也传来一声清亮的问候。\n\n原来，想听见自己的声音，有时候需要先安静下来。",
    "第一句放慢。读到“过了一会儿”时，停一拍，再接住远处的回声。",
  ],
  [
    "把一件事讲清楚",
    "即兴表达",
    "如果只有一分钟，你会怎样介绍自己最熟悉的地方？先说出它的名字，再讲一个只有你留意过的细节。比如，下雨时，老街的石板会泛出一层青色。\n\n最后，邀请听众和你一起去看看。让他们记住一个画面，就够了。",
    "读完后，试着把老街换成你熟悉的地方，脱稿说一次。",
  ],
  [
    "清晨的菜市场",
    "吐字训练",
    "青菜青青，青葱清香。清早的菜市场里，卖菜的陈婶撑开长长的遮阳伞，把一筐青椒、一筐青豆，整整齐齐摆在石阶上。\n\n小程提着菜篮穿过长街，清清楚楚地说：“陈婶，称上三斤新鲜的青菜！”",
    "先区分“青、清”和“陈、程、称”，把字音读清楚再提速。",
  ],
  [
    "一封慢信",
    "情感表达",
    "信封上的邮戳已经模糊了，纸上的字却依旧清楚。你问我，院子里那棵小树今年开花了吗？我想了想，放下笔，推开窗。\n\n风把一朵白花送到桌上。我把它夹进信纸里，写下了回信的第一行。",
    "问句轻轻上扬，最后一段压低音量，像在对一个朋友说话。",
  ],
  [
    "海边的灯塔",
    "节奏训练",
    "潮水退去，沙滩上留下弯弯曲曲的水纹。傍晚的海面很安静，一艘小船调转方向，慢慢驶向港口。\n\n天色一点一点暗下来。忽然，远处的灯塔亮了。那束光越过浪尖，也照亮了岸边等船归来的人。",
    "前两句连贯舒缓，读到“忽然”时加快一点，再放慢收尾。",
  ],
  [
    "说出你的建议",
    "职场表达",
    "我建议把周五的讨论提前到周四。最近两次会议结束后，大家都来不及在周末前确认分工。如果早一天碰面，我们就能留出时间处理疑问。\n\n可以先试行两周，再看看临时变更的次数有没有减少。",
    "把建议、理由和验证方式分成三个意群，段与段之间换气。",
  ],
  [
    "桥上的风",
    "散文朗读",
    "傍晚，我常从河上的小桥走过。桥这头，是收起棋盘的老人。桥那头，是背着书包飞奔的孩子。水面上，最后一抹天光被船桨轻轻划开。\n\n风从两岸吹来，带着饭菜的香味，也带着一声声熟悉的呼唤。",
    "“桥这头”和“桥那头”要有呼应，读出视线从近到远的变化。",
  ],
  [
    "怎样道谢",
    "日常沟通",
    "谢谢你昨晚陪我把发言稿读了一遍。你提醒我，开头那段故事里，最打动人的细节藏在最后一句。我把它移到了前面。\n\n今天我一开口，就看见台下有人抬起了头。那一刻，我特别想把这个好消息告诉你。",
    "说出一件具体的帮助，把重音落在它带来的改变上。",
  ],
  [
    "石桥和石狮",
    "吐字训练",
    "石桥上有四只石狮，石桥下有十只水鸟。四只石狮守着石桥，十只水鸟时而戏水，时而梳理翅膀。\n\n小史站在石桥上数水鸟，数到第十只，水鸟一齐飞过了石桥。小史笑着说，还是石狮好数！",
    "把“四”和“十”单独慢读两遍，再读整段，注意鼻息。",
  ],
  [
    "在书页之间",
    "叙事表达",
    "整理旧书时，一张小小的车票从书页间滑了出来。那是一趟开往北方的慢车，出发的时间是清晨六点。窗外的麦田一片金黄，邻座的孩子一直在数电线杆。\n\n我合上书，忽然想起，那天我也跟着数了一路。",
    "开头平实，读到车窗外的景色时，把回忆里的笑意带出来。",
  ],
  [
    "说好一个开场",
    "演讲入门",
    "各位，今天出门之前，你最后检查的一样东西是什么？有人摸了摸钥匙，有人看了看手机。我却折回去，关掉了厨房里的一盏小灯。\n\n今天想和大家聊聊，那些不费力气，却能让生活发生一点变化的小习惯。",
    "提问后给听众两秒钟思考，最后一句落到今天的主题上。",
  ],
  [
    "跑道的最后一圈",
    "气息训练",
    "最后一圈，脚步慢了下来。教练站在弯道边，没有催我加速。他跟着我的步子，一下一下打着拍子。\n\n吸气，抬头，看向前方。沿着白色的跑道线，我又迈出一步，再迈出一步。终点，终于出现在了眼前。",
    "短句之间快速补气，长句保持音量均匀，不要一口气硬撑。",
  ],
  [
    "一把旧钥匙",
    "叙事表达",
    "搬家的最后一天，我在抽屉里找到一把旧钥匙。它打不开新家的门，也打不开楼下的信箱。我想了半天，才记起那是小时候自行车的钥匙。\n\n车子早就不见了，可握住它的时候，我好像又听见车铃在巷子里响。",
    "先交代悬念，再揭晓答案。最后一句里把“又”稍微拉长。",
  ],
  [
    "雨后的窗台",
    "气息训练",
    "雨停了，窗台上的水珠一颗一颗滚落，打在楼下宽大的芭蕉叶上。远处的天空从深灰色，慢慢变成一片透亮的蓝。\n\n我打开窗，让潮湿的风吹进来。屋子里很静，连时钟的脚步也像是轻了许多。",
    "逗号前留一点气，最后四个字轻轻落下，避免吞掉尾音。",
  ],
  [
    "给不同意见留个位置",
    "日常沟通",
    "我明白你想尽快做出决定，也赞同先从小范围开始。让我担心的是，如果周一就开始，负责答疑的同事可能来不及准备。\n\n我们能不能先把常见问题列出来，明天下午一起过一遍，再确定开始的时间？",
    "先复述共识，再提出顾虑。问句留出空间，让对方接话。",
  ],
  [
    "一碗热汤",
    "情感表达",
    "我推开门的时候，厨房里还亮着灯。父亲把锅盖掀开一条缝，白白的热气一下子涌了出来。他没问我为什么回来得这么晚，只是把碗往我面前推了推。\n\n“慢慢喝，”他说，“锅里还有。”",
    "旁白和人物说话换一种语气，试着把最后四个字说得温暖些。",
  ],
  [
    "花房里的风",
    "吐字训练",
    "花房后方有一排红花，花房前方有一排黄花。风从花房后方吹过来，红花轻轻晃。风从花房前方吹过去，黄花也跟着晃。\n\n花匠扶好花盆，回头一看，蝴蝶已经飞过了花房。",
    "先练“花、房、黄、风”的声母，保持嘴唇放松，再连起来读。",
  ],
  [
    "一条有用的消息",
    "职场表达",
    "今天的活动改到图书馆二楼，开始时间仍然是下午三点。原来的场地临时需要维修，入口处会有同事为大家指路。\n\n已经报名的朋友，带上原来的确认信息就可以入场。如果需要无障碍通道，请从东门乘电梯上楼。",
    "读清地点、时间和行动指引，让只听一次的人也知道该怎么做。",
  ],
];

const en: Entry[] = [
  [
    "Across the valley",
    "散文朗读",
    "The valley wakes slowly. A thin line of sunlight reaches the trees, but the river is still in shadow. I stand by the water and call out a quiet hello.\n\nFor a moment, nothing happens. Then a voice comes back from the other side. It sounds a little like mine, and a little like the morning.",
    "在“nothing happens”之后留出一拍，用声音表现回声到来的变化。",
  ],
  [
    "One small detail",
    "即兴表达",
    "Think about a place you know well. What is the first thing you notice when you arrive? It might be the sound of a gate, or the smell of fresh bread.\n\nStart with that one small detail. Give your listener a moment to picture it. Then tell the story of why you keep coming back.",
    "重读 gate 和 bread，读完再换成自己的两个例子。",
  ],
  [
    "A walk by the sea",
    "吐字训练",
    "Six small sailing boats are sitting by the shore. The sea is still, and the sky is soft and silver. A sailor steps onto the first boat and slowly lifts a sail.\n\nSoon the other boats follow. From the shore, they look like six white birds sliding across the water.",
    "区分 sea 和 shore 的起始音。放松下巴，不追求速度。",
  ],
  [
    "The last train",
    "叙事表达",
    "I ran all the way to the station. The last train was still there, its doors wide open. I found a seat by the window and took a long breath.\n\nOnly then did I see the small paper bag on the platform. My dinner was about to spend the night at the station.",
    "前两句略快，最后一句放慢一点，让听众听到故事的转折。",
  ],
  [
    "A better meeting",
    "职场表达",
    "Could we move our meeting to Thursday morning? That would give everyone a full day to check the plan before the weekend. We could send out the main questions on Wednesday and keep the meeting short.\n\nLet us try it for two weeks. After that, we can decide together whether to keep the new time.",
    "突出 Thursday 和 two weeks，建议句使用自然、礼貌的语气。",
  ],
  [
    "A letter home",
    "情感表达",
    "You asked if the little tree in the garden had started to bloom. I put down my pen and opened the window. A single white flower fell onto the desk.\n\nI folded it inside this letter. By the time you read these words, I hope the tree will be covered in flowers.",
    "第二段像给老朋友读信，最后一句留足气息。",
  ],
  [
    "The tide turns",
    "气息训练",
    "There is a quiet moment between the waves. Water runs back over the stones, a bird lands on the wet sand, and the wind lifts the edge of my coat.\n\nThen the next wave arrives. It rolls up the beach in a long white line, reaching just far enough to touch my shoes.",
    "并列的三个动作各读成一组，注意长句末尾的 shoes。",
  ],
  [
    "Before we begin",
    "演讲入门",
    "Before we begin, take a look around this room. How many people have you met before? Now imagine that one person here has the answer to a question you have been asking for months.\n\nToday we have a chance to find that person. Let us begin with a short introduction.",
    "问题后留白，最后一句有邀请感，避免逐词停顿。",
  ],
  [
    "Green glass",
    "吐字训练",
    "Grace grows green grapes in a little glass garden. Every morning she brings a glass of water, checks the leaves, and turns the pots toward the light.\n\nOne Friday, Grace found a tiny green frog under the biggest leaf. The frog looked at Grace. Grace looked at the frog.",
    "慢读 green grapes 和 glass garden，将辅音群完整发出。",
  ],
  [
    "A useful mistake",
    "叙事表达",
    "My first loaf of bread was flat and hard. I had followed every step in the book except one. I had forgotten to give the dough time to rise.\n\nThe next morning I tried again. This time I put the bowl near the window, made some tea, and waited.",
    "第一段在 except one 后停顿，最后三个动作由快到慢。",
  ],
  [
    "Finding the words",
    "日常沟通",
    "Thank you for listening to my talk last night. You noticed that the best part of the story was hidden in the last sentence. I moved it right to the beginning.\n\nThis morning, as soon as I started speaking, three people in the front row looked up and smiled.",
    "强调 last 和 beginning 的对比，微笑着读出最后一句。",
  ],
  [
    "Lights on the river",
    "节奏训练",
    "At sunset the city lights come on, one by one. The river catches each little light and stretches it into a long bright ribbon. A boat passes under the bridge.\n\nFor a few seconds, the ribbons break into a thousand pieces. Then the water settles, and the city appears again.",
    "one by one 保持均匀，转折时改变速度。",
  ],
  [
    "A clear invitation",
    "日常沟通",
    "We are meeting outside the library at nine on Saturday morning. Bring a pair of comfortable shoes and a bottle of water. The walk takes about an hour, with a short stop at the old bridge.\n\nIf it rains, we will meet inside the library instead. Everyone is welcome.",
    "把时间和地点读得格外清楚，最后一句自然落音。",
  ],
  [
    "Room to listen",
    "演讲入门",
    "Imagine a conversation with no pauses at all. Each person starts talking before the other has finished. Ideas rush past, but very few of them stay.\n\nNow leave a little space after a question. Wait for the other person to think. You might hear something you never expected.",
    "在第二段刻意放慢节奏，让表达本身示范停顿。",
  ],
  [
    "The garden gate",
    "气息训练",
    "The old garden gate makes a different sound in every season. In winter it gives a sharp little cry. In spring it opens with a long, soft sigh.\n\nBy the middle of summer the wood has grown warm and heavy, and it takes both hands to push the gate open.",
    "冬天和春天两句避免断气，读出不同的质感。",
  ],
  [
    "Take the next step",
    "职场表达",
    "We have three things to finish before Friday. First, we need to check the numbers. Next, we need to agree on a short message for our customers. Finally, we need someone to answer questions.\n\nI can take care of the numbers. Who would like to help with the message?",
    "first、next 和 finally 形成清楚路标，提问时放松。",
  ],
  [
    "The blue bicycle",
    "情感表达",
    "My brother taught me to ride a blue bicycle. He ran beside me down a quiet street, holding the back of the seat. I kept asking him to stay close.\n\nWhen I finally looked over my shoulder, he was standing far behind me, waving both hands in the air.",
    "把最后一段当成刚刚发现的惊喜讲出来。",
  ],
  [
    "Rain on the roof",
    "散文朗读",
    "A light rain begins just before dawn. At first I can count the drops on the roof. One, two, three. Then they come so quickly that the whole house seems to hum.\n\nI close my book and sit by the window. For once, there is no need to hurry.",
    "数字之间有间隔，中段连贯，结尾渐慢。",
  ],
];

export function lessonsFor(date: string, language: Language, count: Count): Lesson[] {
  const pool = language === "zh" ? zh : en;
  const day = Math.floor(Date.parse(date + "T12:00:00Z") / 86400000);
  const start = (((day * 5 + 5) % pool.length) + pool.length) % pool.length;
  return Array.from({ length: count }, (_, i) => {
    const n = (start + i) % pool.length;
    const [title, category, content, tip] = pool[n];
    return {
      uid: `${date}:${language}:${n}`,
      date,
      title,
      category,
      content,
      tip,
      language,
      picture: n % 4,
    };
  });
}

export function lessonLength(lesson: Lesson) {
  const units =
    lesson.language === "zh"
      ? (lesson.content.match(/\p{Script=Han}/gu) ?? []).length
      : lesson.content.trim().split(/\s+/).length;
  return {
    units,
    seconds: Math.max(5, Math.round((60 * units) / (lesson.language === "zh" ? 185 : 115))),
  };
}
