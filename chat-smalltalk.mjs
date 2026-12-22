// Only whole conversational turns get a local reply. Keep area names, parcel numbers
// and the user's question intact when removing a greeting at a word boundary.
const opening=/^(?:안\s*(?:녕+|뇽|영|녀|냥|냐)(?:\s*하(?:세요+|세여|세용|새요|세욤|셈|십니까|심까))?|아녕|앙녕(?:하세요)?|반갑습니다|반가워(?:요|용|여)?|방가(?:방가|워요?)?|좋은\s*아침(?:이에요)?|하이+(?:루)?|헬로우?|(?:ㅎㅇ)+|hello+|hi+|hey)(?=$|[\s\p{P}\p{S}ㅋㅎ])/iu;
const greetings=/^(?:안녕하신가요|안녕하세|안녕하세요오|안녀엉|안녕하세요용|안녕요|안냐세요|반가반가|처음뵙겠습니다|잘부탁해(?:요)?|잘부탁드립니다|여보세요|저기요|계세요|거기있(?:어|니|나요)|똑똑|잘지내(?:요|고있어)?|goodmorning)$/;
const thanks=/^(?:정말|너무|진짜|네|응|아|오)?(?:고마(?:워+|와|웡|오|움)(?:요|용|여)?|고맙(?:다|습니다|습니당|네요|슴다|네)|감사(?:해요?|합니다|합니당|함다|드려요|드립니다|용|요|감사)?|ㄱㅅ(?:ㄱㅅ)?|땡큐|thanks?|thankyou|thx)$/;
function asksWho(word){
  const tail=word.replace(/^(?:그래서)?(?:넌|너는|너|당신은|니가|네가|여긴|여기는|이건|챗봇은|모아타운맵은|모아타운맵이)/,'');
  return /^(?:누구(?:야|니|냐|세요|예요|에요|인가요|신가요)?|뭐(?:야|니|냐|예요|에요)|무엇인가요)$/.test(tail) ||
    /^(?:이름(?:이|은)?뭐(?:야|니|예요|에요)|자기소개(?:해줘|해주세요)?|소개해줘|정체가뭐야|ai야|챗봇이야)$/.test(tail);
}
function asksHelp(word){
  const tail=word.replace(/^(?:넌|너는|너|여기서|여긴|이거|챗봇|지도|모아타운맵ai|모아타운맵)/,'');
  return /^(?:도움말?|사용법(?:알려줘|좀|이뭐야|알려주세요)?|사용방법|이용방법|help|기능(?:소개|알려줘)?)$/.test(tail) ||
    /^(?:도와(?:줘|주세요|줄래|줄수있어|줄수있나요)|뭐해(?:요)?|뭐하(?:니|고있어|는거야|는애야|는곳이야))$/.test(tail) ||
    /^(?:뭘|뭐|무엇을|어떤걸|어떤일을)(?:할|해줄|알려줄|물어볼|도와줄)(?:수[있잇](?:어|니|나요|어요|죠|는거야)|줄알아)$/.test(tail) ||
    /^(?:어떻게|어케)(?:써|쓰나요|쓰는거야|사용해|사용하나요|시작해|시작하면돼)$/.test(tail) ||
    /^(?:어떤질문을?|무슨질문을?|뭘|뭐)(?:하면돼|하면되나요|해도돼|물어봐|물어보면돼|물어볼까|물어봐도돼|물어봐야해)$/.test(tail);
}
function asksSimpler(word){
  const tail=word.replace(/^(?:아직도|아직|좀더|좀|조금더|조금|더|다시)?(?:잘)?/,'');
  return /^(?:모르겠(?:어|어요|다|는데|는데요|네|습니다)|모르겟어|몰라요?|이해가?안(?:돼|돼요|되는데|가|가요|됨|됩니다)|이해가?어려워요?|어려워요?)$/.test(tail) ||
    /^(?:무슨(?:뜻|말|소리)(?:이야|인지모르겠어|이에요|인가요|이니)|쉽게(?:좀)?(?:말해|설명해|풀어)(?:줘|주세요|줄래))$/.test(tail);
}
const plain={
  basics:'모아타운은 동네 전체의 길과 공원, 주택을 함께 계획하는 곳이에요. 그 안에서 이웃들이 모여 집을 새로 짓는 개별 사업을 모아주택이라고 해요.',
  process:'동네 전체의 계획과 구역별 공사는 따로 진행돼요. 동네 계획이 승인돼도 집을 바로 짓는 건 아니에요. 각 구역의 사업 단계도 확인해야 해요.',
  contractor:'시공사는 실제로 집을 짓는 회사예요. 입찰은 회사를 모집하는 과정이에요. 어느 회사가 뽑혔는지는 선정 결과를 확인해야 해요.',
  units:'계획 세대수는 현재 계획대로 지으면 몇 가구가 살 수 있는지를 뜻해요. 계획이 바뀌면 가구 수도 달라질 수 있어요.',
  review:'주민공람은 계획을 확정하기 전에 주민에게 먼저 보여 주고 의견을 듣는 절차예요. 공고에서 의견을 낼 기한과 장소를 확인해 보세요.',
  news:'게시일은 공고가 올라온 날이고, 확인일은 그 자료를 확인한 날이에요. 실제로 무엇이 바뀌었는지는 공고 원문에서 확인할 수 있어요.',
  association:'조합은 주민을 대표해 사업을 이끌고, 정비업체는 서류 작업과 절차를 도와요.',
  boundary:'지도에 보이는 핀은 대표 위치예요. 특정 땅이 구역에 들어가는지는 최신 고시의 경계 도면으로 확인해야 해요.',
  view:'입체 보기는 건물이 어떻게 들어설지 그려 본 예시예요. 실제 건물의 위치나 모양은 바뀔 수 있어요.'
};
const steps={
  착공:'착공은 공사를 시작하는 거예요. 공사 시작일을 알려면 해당 구역의 착공 자료를 확인해야 해요.',
  준공:'준공은 건물을 다 지은 단계예요. 실제로 이사할 수 있는 날짜는 입주 안내를 따로 확인해야 해요.',
  입주:'입주는 새 집에 들어가 사는 거예요. 실제 날짜는 해당 구역의 입주 안내를 확인해 보세요.',
  조합설립:'주민들이 사업을 함께 추진할 단체를 만드는 과정이에요. 조합설립인가는 그 단체가 공식적으로 인가를 받았다는 뜻이에요.',
  심의:'심의는 계획에 고칠 점이 있는지 살펴보는 절차예요. 심의를 신청한 것과 통과한 것은 달라요.'
};

function gettingStarted(selected){
  return selected?'“지금 어느 단계야?”라고 물어보세요. 선택한 곳의 진행 상황과 다음에 확인할 일을 알려 드릴게요.':
    '“신월동 찾아줘”처럼 동네 이름을 보내 주세요. 목록에서 구역을 누르면 지도로 이동해요. “모아타운이 뭐야?”부터 물어봐도 좋아요.';
}

export function conversationInput(text,selected,previous){
  const source=text.trim().normalize('NFC');
  let rest=source;
  while(opening.test(rest))rest=rest.replace(opening,'').replace(/^[\s\p{P}\p{S}\uFE0Fㅋㅎ]+/u,'');
  const greeting=rest!==source;
  const compact=rest.toLowerCase().replace(/[\s\p{P}\p{S}\uFE0F]+/gu,'');
  const word=compact.replace(/[ㅋㅎ]+$/,'');
  const hello='안녕하세요! 😊 ';
  if((greeting && !word) || greetings.test(word) || /^👋[🏻-🏿]?$/u.test(source))return {reply:hello+(selected?
    '지금 보고 계신 구역에서 어떤 점이 궁금하세요?':'모아타운맵 AI예요. 오늘은 어떤 동네가 궁금하세요?')};
  if(thanks.test(word))return {reply:'도움이 됐다니 다행이에요! 궁금한 점이 생기면 언제든 물어보세요.'};
  if(asksWho(word))return {reply:(greeting?hello:'')+'저는 모아타운맵 AI예요. 서울 모아타운의 진행 상황과 전망을 공식 자료에 근거해 쉽게 설명해 드려요.'};
  if(asksHelp(word))return {reply:(greeting?hello:'')+'동네 찾기부터 사업 단계, 시공사, 최근 공고까지 도와드려요. '+gettingStarted(selected)};
  if(asksSimpler(word)){
    const explanation=steps[previous?.subject]??plain[previous?.topic];
    return explanation?{reply:explanation,topic:previous.topic}:{reply:'괜찮아요. '+gettingStarted(selected)};
  }
  if(/^(?:잘가요?|안녕히가세요|안녕히계세요|다음에봐요?|또봐요?|바이(?:바이)?|ㅂㅂ|bye)$/.test(word))return {reply:'다음에 또 만나요! 좋은 하루 보내세요.'};
  if(/^[ㅋㅎ]+$/.test(compact) || /^(?:하하|헤헤|호호|웃겨|재밌네)$/.test(word))return {reply:'😊 편하게 물어보세요!'};
  if(/^(?:네+|응+|넵|예|ㅇㅇ|그렇구나|아하|알겠(?:어|어요|습니다)|오케이|좋아(?:요)?|ok(?:ay)?)$/.test(word) || /^👍[🏻-🏿]?$/u.test(source))
    return {reply:'좋아요! 더 궁금한 점이 있으면 이어서 물어보세요.'};
  // Never infer a project or change a zone code while tidying up casual phrasing.
  return {text:rest||source,greeting};
}
