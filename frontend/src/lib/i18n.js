// Language choice. Finnish text is the key; a string without a translation stays Finnish.
const KEY = "picsel_lang";
export const LANGS = [["fi", "FI"], ["en", "EN"], ["ru", "RU"], ["zh", "中文"]];
const T = {}; // fi -> [en, ru, zh]
const add = (fi, en, ru, zh) => { T[fi] = [en, ru, zh]; };

add("NAINEN", "WOMAN", "ЖЕНЩИНА", "女");
add("MIES", "MAN", "МУЖЧИНА", "男");
add("MUU", "OTHER", "ДРУГОЕ", "其他");
add("Koodi lähetetty tekstiviestinä", "Code sent by text message", "Код отправлен по SMS", "验证码已通过短信发送");
add("Puhelinnumero", "Phone number", "Номер телефона", "电话号码");
add("PUHELINNUMERO", "PHONE NUMBER", "НОМЕР ТЕЛЕФОНА", "电话号码");
add("LÄHETÄ UUSI KOODI", "SEND A NEW CODE", "ОТПРАВИТЬ НОВЫЙ КОД", "重新发送验证码");
add("📱 LÄHETÄ KOODI", "📱 SEND CODE", "📱 ОТПРАВИТЬ КОД", "📱 发送验证码");
add("Tekstiviestikoodi", "Text message code", "Код из SMS", "短信验证码");
add("KOODI", "CODE", "КОД", "验证码");
add("Tämä ei ole Picselin QR-avain", "This is not a Picsel QR key", "Это не QR-ключ Picsel", "这不是 Picsel 的二维码密钥");
add("Kuvaa ei voitu lukea", "The picture could not be read", "Не удалось прочитать изображение", "无法读取图片");
add("Kuvaa ei voitu käyttää", "The picture could not be used", "Не удалось использовать изображение", "无法使用图片");
add("NÄYTÄ QR-AVAIMESI", "SHOW YOUR QR KEY", "ПОКАЖИТЕ СВОЙ QR-КЛЮЧ", "出示你的二维码密钥");
add("Näytä avain kameralle tai valitse tallentamasi avainkuva.", "Show the key to the camera or pick your saved key picture.", "Покажите ключ камере или выберите сохранённую картинку ключа.", "将密钥对准相机，或选择已保存的密钥图片。");
add("PALAA PUHELINNUMEROLLA", "RETURN WITH PHONE NUMBER", "ВЕРНУТЬСЯ ПО НОМЕРУ", "用电话号码返回");
add("Saat koodin tekstiviestinä numeroon, jolla liityit.", "A code is texted to the number you joined with.", "Код придёт по SMS на номер, с которым вы регистрировались.", "验证码将发送到你注册时使用的号码。");
add("PALAA KUVALLA", "RETURN WITH A PICTURE", "ВЕРНУТЬСЯ ПО ФОТО", "用图片返回");
add("PALAA PIKSELIISI", "RETURN TO YOUR PIXEL", "ВЕРНИТЕСЬ К СВОЕМУ ПИКСЕЛЮ", "回到你的像素");
add("🔑 NÄYTÄ QR-AVAIN", "🔑 SHOW QR KEY", "🔑 ПОКАЗАТЬ QR-КЛЮЧ", "🔑 出示二维码密钥");
add("Tai nimesi ja tuliaiskuvasi:", "Or your name and gift picture:", "Или ваше имя и фото подарка:", "或输入名字并出示礼物照片：");
add("Nimi", "Name", "Имя", "名字");
add("NIMESI", "YOUR NAME", "ВАШЕ ИМЯ", "你的名字");
add("NIMI", "NAME", "ИМЯ", "名字");
add("Näytä sama kuva, jonka annoit conciergelle tuliaiseksi. Se on avaimesi.", "Show the same picture you gave the concierge as a gift. It is your key.", "Покажите то же фото, что подарили консьержу. Это ваш ключ.", "出示你送给管家的同一张照片，它就是你的钥匙。");
add("🔑 NÄYTÄ KUVA", "🔑 SHOW PICTURE", "🔑 ПОКАЗАТЬ ФОТО", "🔑 出示照片");
add("Kuva kadonnut? Palaa puhelinnumerolla.", "Lost the picture? Return with your phone number.", "Потеряли фото? Вернитесь по номеру телефона.", "照片丢了？用电话号码返回。");
add("UUSI PELAAJA", "NEW PLAYER", "НОВЫЙ ИГРОК", "新玩家");
add("Palaa omaan pikseliin", "Return to my pixel", "Вернуться к своему пикселю", "回到我的像素");
add("Poimi esine oikeasta elämästä. Valitse sille paikka huoneessasi.", "Pick an object from real life. Choose a place for it in your room.", "Возьмите предмет из реальной жизни. Выберите ему место в своей комнате.", "从现实生活中挑一件物品，在你的房间里给它找个位置。");
add("Sukupuoli", "Gender", "Пол", "性别");
add("Pikselin teema", "Pixel theme", "Тема пикселя", "像素主题");
add("PIKSELIN TEEMA", "PIXEL THEME", "ТЕМА ПИКСЕЛЯ", "像素主题");
add("Teema kertoo, mistä pikselillesi kasvava pino kertoo.", "The theme tells what the pile growing on your pixel is about.", "Тема говорит, о чём стопка, растущая на вашем пикселе.", "主题说明你像素上不断增高的堆叠是关于什么的。");
add("Ota uusi kuva", "Take a new picture", "Сделать новое фото", "重新拍照");
add("Lahjasi conciergelle", "Your gift to the concierge", "Ваш подарок консьержу", "你给管家的礼物");
add("TULIAINEN CONCIERGELLE", "A GIFT FOR THE CONCIERGE", "ПОДАРОК КОНСЬЕРЖУ", "给管家的礼物");
add("Kuvaa yksi esine ympäriltäsi. Se jää conciergen varastoon, ja joku löytää sen vielä.", "Photograph one object around you. It goes into the concierge's store, and someone will find it one day.", "Сфотографируйте предмет рядом с вами. Он попадёт в кладовую консьержа, и кто-то его найдёт.", "拍下身边的一件物品。它会进入管家的仓库，总有一天会有人发现它。");
add("🔑 Pidä kuva tallessa puhelimessasi: näyttämällä sen pääset takaisin pikseliisi.", "🔑 Keep the picture on your phone: show it to get back to your pixel.", "🔑 Сохраните фото в телефоне: покажите его, чтобы вернуться к своему пикселю.", "🔑 把照片保存在手机里：出示它即可回到你的像素。");
add("💾 TALLENNA KUVA", "💾 SAVE PICTURE", "💾 СОХРАНИТЬ ФОТО", "💾 保存照片");
add("OTA UUSI", "RETAKE", "ПЕРЕСНЯТЬ", "重拍");
add("📷 KUVAA ESINE", "📷 PHOTOGRAPH AN OBJECT", "📷 СНЯТЬ ПРЕДМЕТ", "📷 拍摄物品");
add("Jokaisella on vain yksi pikseli. Numeroosi tulee koodi, joka sitoo kuvan ja numeron pikseliisi. Muut eivät näe numeroa, ja samalla numerolla voi liittyä vain kerran.", "Everyone has only one pixel. A code sent to your number ties the picture and number to your pixel. Others cannot see the number, and each number can join only once.", "У каждого только один пиксель. Код, отправленный на ваш номер, привяжет фото и номер к пикселю. Другие номер не видят, зарегистрироваться с ним можно только раз.", "每人只有一个像素。发到你号码的验证码会把照片和号码绑定到你的像素。别人看不到号码，每个号码只能注册一次。");
add("TAKAISIN", "BACK", "НАЗАД", "返回");
add("Seikkailu", "Explore", "Квест", "探索");
add("Ihmiset", "People", "Люди", "社交");
add("Oma", "Mine", "Моё", "我的");
add("Kadulle", "To the street", "На улицу", "上街");
add("Kaiva tunnelia", "Dig a tunnel", "Копать туннель", "挖隧道");
add("Kuiskaukset", "Whispers", "Шёпот", "悄悄话");
add("Sokkotreffit", "Blind date", "Свидание вслепую", "盲约");
add("Peru sokkotreffit", "Cancel blind date", "Отменить свидание", "取消盲约");
add("Kirstu", "Treasure chest", "Сундук", "宝箱");
add("Pikseliäpit", "Pixel apps", "Приложения", "像素应用");
add("Poistu", "Leave", "Выйти", "退出");
add("REKISTERÖIDY", "SIGN UP", "РЕГИСТРАЦИЯ", "注册");
add("Conciergen varastossa {n} esinettä tulijoilta. Mitä sinä tuot?", "The concierge's store holds {n} objects from newcomers. What will you bring?", "В кладовой консьержа предметов от новичков: {n}. Что принесёте вы?", "管家的仓库里有 {n} 件新人带来的物品。你会带来什么？");

export const getLang = () => {
  try {
    return localStorage.getItem(KEY) || "fi";
  } catch {
    return "fi";
  }
};
let lang = getLang();
export const setLang = (l) => {
  lang = l;
  document.documentElement.lang = l;
  try {
    localStorage.setItem(KEY, l);
  } catch { /* private mode: the choice lasts until reload */ }
};
export const t = (fi) => (lang === "fi" ? fi : T[fi]?.[["en", "ru", "zh"].indexOf(lang)] || fi);
