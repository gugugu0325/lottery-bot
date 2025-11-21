import {
    Client,
    GatewayIntentBits,
    Partials,
    REST,
    Routes,
    SlashCommandBuilder
} from "discord.js";
import dotenv from "dotenv";
dotenv.config();

// =====================================================
// Discord Client
// =====================================================
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.MessageContent
    ],
    partials: [Partials.Message, Partials.Reaction, Partials.Channel]
});

// =====================================================
// 儲存正在進行中的抽獎（方便 /抽獎結束、/重新抽獎）
// =====================================================
let activeDraw = null; 
// 內容格式：{
//   message: DiscordMessage,
//   participants: [user],
//   winnersCount: number
// }

// =====================================================
// 日期解析（11/21 18:45 + 台灣時間）
// =====================================================
function parseTaiwanTime(str) {
    const match = str.match(/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/);
    if (!match) return null;

    const month = parseInt(match[1]);
    const day = parseInt(match[2]);
    const hour = parseInt(match[3]);
    const minute = parseInt(match[4]);

    const year = new Date().getFullYear();

    return new Date(`${year}-${month}-${day}T${hour}:${minute}:00+08:00`);
}

// =====================================================
// Slash 指令
// =====================================================
const commands = [
    new SlashCommandBuilder()
        .setName("抽獎開始")
        .setDescription("建立一個新的抽獎活動")
        .addStringOption(option =>
            option.setName("截止時間")
                .setDescription("格式：11/21 18:45")
                .setRequired(true))
        .addIntegerOption(option =>
            option.setName("中獎人數")
                .setDescription("要抽幾位？")
                .setRequired(true))
        .addStringOption(option =>
            option.setName("備註")
                .setDescription("可空白")
                .setRequired(false)),

    new SlashCommandBuilder()
        .setName("抽獎結束")
        .setDescription("手動提前結束抽獎並立即抽出中獎者"),

    new SlashCommandBuilder()
        .setName("重新抽獎")
        .setDescription("使用同一組參加者重新抽獎"),
];

const rest = new REST({ version: "10" }).setToken(process.env.TOKEN);

(async () => {
    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
    console.log("Slash 指令註冊完成");
})();

// =====================================================
// 抽獎邏輯
// =====================================================
client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand()) return;

    // =====================================================
    // /抽獎開始
    // =====================================================
    if (interaction.commandName === "抽獎開始") {

        if (activeDraw)
            return interaction.reply("⚠️ 已經有一場抽獎正在進行中，請先用 /抽獎結束");

        const timeStr = interaction.options.getString("截止時間");
        const winnersCount = interaction.options.getInteger("中獎人數");
        const note = interaction.options.getString("備註") || "無";

        const endTime = parseTaiwanTime(timeStr);

        if (!endTime || isNaN(endTime.getTime())) {
            return interaction.reply({
                content: "❌ 時間格式錯誤！請使用：11/21 18:45",
                ephemeral: true
            });
        }

        const now = new Date();
        if (endTime <= now) {
            return interaction.reply({
                content: "❌ 截止時間已經過去了！",
                ephemeral: true
            });
        }

        const embed = {
            title: "🎉《抽獎活動啟動》",
            description:
`⚙️ **按 🎉 參加抽獎**
━━━━━━━━━━━━━━━━━━
🕒 **截止時間**：\`${timeStr}\`
🏆 **名額**：\`${winnersCount} 位\`
📝 **備註**：\`${note}\`
━━━━━━━━━━━━━━━━━━
🧑‍🤝‍🧑 **目前參加人數：0**
`,
            color: 0x1E1E1E,
            thumbnail: { url: "https://cdn-icons-png.flaticon.com/512/1055/1055646.png" },
            footer: { text: "春光谷抽獎系統" }
        };

        const msg = await interaction.reply({ embeds: [embed], fetchReply: true });
        await msg.react("🎉");

        activeDraw = {
            message: msg,
            participants: [],
            winnersCount,
        };

        client.on("messageReactionAdd", async (reaction, user) => {
            if (!activeDraw) return;
            if (reaction.message.id !== msg.id) return;
            if (user.bot) return;

            const users = await reaction.users.fetch();
            const count = users.filter(u => !u.bot).size;

            embed.description = embed.description.replace(/參加人數：\d+/, `參加人數：${count}`);
            msg.edit({ embeds: [embed] });

            activeDraw.participants = users.filter(u => !u.bot).map(u => u);
        });

        const ms = endTime - now;

        // 自動抽獎
        setTimeout(async () => {
            if (!activeDraw) return;
            finishDraw(interaction);
        }, ms);
    }

    // =====================================================
    // /抽獎結束（手動）
    // =====================================================
    if (interaction.commandName === "抽獎結束") {
        if (!activeDraw)
            return interaction.reply("❌ 目前沒有正在進行的抽獎");

        finishDraw(interaction);
    }

    // =====================================================
    // /重新抽獎
    // =====================================================
    if (interaction.commandName === "重新抽獎") {
        if (!activeDraw)
            return interaction.reply("❌ 沒有可重新抽獎的活動");

        reroll(interaction);
    }
});

// =====================================================
// 完成抽獎（自動 or 手動）
// =====================================================
function finishDraw(interaction) {
    const { participants, winnersCount } = activeDraw;

    if (participants.length === 0) {
        interaction.followUp("❌ 沒有人參加抽獎。");
        activeDraw = null;
        return;
    }

    const pool = [...participants];
    const winners = [];

    while (winners.length < winnersCount && pool.length > 0) {
        const index = Math.floor(Math.random() * pool.length);
        winners.push(pool[index]);
        pool.splice(index, 1);
    }

    const winnerList = winners.map(w => `🎉 <@${w.id}>`).join("\n");

    interaction.followUp({
        embeds: [{
            title: "🏆《抽獎結果公布》",
            description:
`✨ **恭喜以下中獎者！**
━━━━━━━━━━━━━━━━━━
${winnerList}
━━━━━━━━━━━━━━━━━━
`,
            color: 0x111111,
            thumbnail: { url: "https://cdn-icons-png.flaticon.com/512/190/190411.png" },
            footer: { text: "春光谷抽獎系統 · 抽獎完畢" }
        }]
    });

    activeDraw = null;
}

// =====================================================
// 重新抽獎
// =====================================================
function reroll(interaction) {
    const { participants, winnersCount } = activeDraw;

    if (participants.length === 0)
        return interaction.reply("❌ 無參加者，無法重新抽獎");

    const pool = [...participants];
    const winners = [];

    while (winners.length < winnersCount && pool.length > 0) {
        const index = Math.floor(Math.random() * pool.length);
        winners.push(pool[index]);
        pool.splice(index, 1);
    }

    const winnerList = winners.map(w => `🎉 <@${w.id}>`).join("\n");

    interaction.reply({
        embeds: [{
            title: "🔄《重新抽獎》",
            description:
`✨ **新的中獎者如下：**
━━━━━━━━━━━━━━━━━━
${winnerList}
━━━━━━━━━━━━━━━━━━
`,
            color: 0x222222,
            thumbnail: { url: "https://cdn-icons-png.flaticon.com/512/190/190411.png" },
            footer: { text: "春光谷抽獎系統 · 重新抽獎完成" }
        }]
    });
}

client.login(process.env.TOKEN);
