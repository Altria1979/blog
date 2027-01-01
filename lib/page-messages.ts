import type { Locale } from "./i18n";

type PageMessages = {
  home: { loading: string };
  footprints: { title: string; description: (author: string) => string };
  about: {
    title: string;
    description: (author: string) => string;
    welcome: string;
    avatar: (author: string) => string;
    profileTitle: string;
    profile: string[];
    projectsTitle: string;
    projects: { pokotype: string; violetTalk: string; yomori: string };
    mirror: string;
    profiles: { juejin: string; xiaohongshu: string; yuque: string };
    interestsTitle: string;
    interests: { title: string; description: string }[];
    contactTitle: string;
    email: string;
  };
};

const messages: Record<Locale, PageMessages> = {
  zh: {
    home: { loading: "文章加载中…" },
    footprints: {
      title: "足迹",
      description: (author) => `从年度热力图回看 ${author} 的季度目标和每天的学习、工作、游戏与生活随笔。`,
    },
    about: {
      title: "关于",
      description: (author) =>
        `${author} 的个人简介与代表项目，涵盖实时语音交互、智能体编排、数字员工平台及 AI 辅助语言学习。`,
      welcome: "AI 应用全栈工程师 · 实时语音与智能体系统",
      avatar: (author) => `${author} 的头像`,
      profileTitle: "个人简介",
      profile: [
        "2022 年本科毕业后，前 3 年从事 Java 后端开发，主要负责海外 App 的服务端研发。近 1 年从事全栈开发，专注于中后台智能平台建设，参与了 AI 外呼平台、智能体编排系统和数字员工平台的设计与开发。",
      ],
      projectsTitle: "个人项目精选",
      projects: {
        pokotype: "日语打字训练工具，支持假名输入、整篇文章练习和语音反馈。",
        violetTalk: "AI 日语口语对练应用，集成语音识别、语音合成和 VRM 虚拟形象，支持实时字幕与口型同步。",
        yomori: "日语精读工具，支持文档导入、文字识别、逐句翻译及词汇与语法解析。",
      },
      mirror: "备用入口",
      profiles: { juejin: "掘金", xiaohongshu: "小红书", yuque: "语雀" },
      interestsTitle: "技术研究方向",
      interests: [
        {
          title: "实时语音",
          description: "对比基于 ASR、LLM 和 TTS 的级联方案与端到端语音模型，结合通话回放评估首音延迟、话轮切换和打断后的对话连贯性。",
        },
        {
          title: "AI Infra 与模型",
          description: "通过并发压测和链路追踪分析首 Token 延迟（TTFT）与吞吐量，研究 SGLang 推理服务的部署、多模型路由与故障切换策略。",
        },
        {
          title: "Agent 开发",
          description: "通过 MCP 接入外部工具，使用 A2A 协议在智能体之间分派任务。重点研究长任务的状态持久化，以及人工审批或中断后的上下文恢复。",
        },
        {
          title: "AI 短剧",
          description: "将剧本拆解为分镜，利用角色三视图和参考音频保持跨镜头的人物形象与音色一致，剪辑时重点检查正反打的视线匹配与动作衔接。",
        },
      ],
      contactTitle: "联系方式",
      email: "电子邮件",
    },
  },
  en: {
    home: { loading: "Loading posts…" },
    footprints: {
      title: "Footprints",
      description: (author) => `Explore ${author}’s year, quarterly goals and daily notes on learning, work, games and life. Entries are in Chinese.`,
    },
    about: {
      title: "About",
      description: (author) =>
        `${author}’s professional background and selected projects in conversational AI, agent orchestration, workflow automation, and language learning.`,
      welcome: "Full-stack AI engineer · Real-time voice and agent systems",
      avatar: (author) => `${author}'s avatar`,
      profileTitle: "Professional background",
      profile: [
        "After graduating in 2022, I spent three years building Java backend services for mobile apps serving international markets. Over the past year, I’ve worked as a full-stack engineer building AI platforms for internal operations. My projects include an AI outbound calling platform, an agent orchestration system, and a digital workforce platform.",
      ],
      projectsTitle: "Selected personal projects",
      projects: {
        pokotype: "A Japanese typing trainer with kana exercises, full-length passages, and audio feedback.",
        violetTalk: "A Japanese conversation app that combines speech recognition and synthesis with real-time captions and a lip-synced VRM avatar.",
        yomori: "A Japanese reading tool with document import, OCR, sentence-level translation, and vocabulary and grammar analysis.",
      },
      mirror: "Mirror",
      profiles: { juejin: "Juejin", xiaohongshu: "Xiaohongshu", yuque: "Yuque" },
      interestsTitle: "Research interests",
      interests: [
        {
          title: "Real-time voice",
          description: "I compare cascaded speech recognition, language model, and speech synthesis pipelines with end-to-end voice models. I review recorded calls to assess time to first audio, turn-taking, and conversational continuity after interruptions.",
        },
        {
          title: "AI infrastructure and models",
          description: "I use load tests and distributed traces to analyze time to first token (TTFT) and throughput. I also study model serving with SGLang, request routing across models, and failover strategies.",
        },
        {
          title: "Agent development",
          description: "I use MCP to connect agents to external tools and A2A to delegate tasks between agents. I study how to resume long-running tasks after human approval or an interruption without losing context.",
        },
        {
          title: "AI-generated short dramas",
          description: "I turn scripts into storyboards and use character turnaround sheets and audio references to keep appearances and voices consistent across shots. During editing, I check eyelines and action continuity in shot–reverse shot sequences.",
        },
      ],
      contactTitle: "Contact",
      email: "Email",
    },
  },
  ja: {
    home: { loading: "記事を読み込み中…" },
    footprints: {
      title: "足跡",
      description: (author) => `${author} の四半期ごとの目標や、勉強、仕事、ゲーム、日々の暮らしの記録を年間カレンダーから振り返ります。本文は中国語です。`,
    },
    about: {
      title: "このブログについて",
      description: (author) =>
        `${author} の経歴と主な開発実績。リアルタイム音声対話、AI エージェントの連携、業務自動化、日本語学習支援ツールを紹介します。`,
      welcome: "AI アプリケーションのフルスタックエンジニア · 音声対話とエージェントシステム",
      avatar: (author) => `${author} のアバター`,
      profileTitle: "プロフィール",
      profile: [
        "2022 年に大学を卒業後、3 年間にわたり海外市場向けモバイルアプリのバックエンドを Java で開発しました。この 1 年はフルスタックエンジニアとして、社内業務を支援する AI プラットフォームの構築に取り組み、AI 自動架電システム、エージェントのオーケストレーション基盤、デジタルワーカー基盤の設計・開発に携わっています。",
      ],
      projectsTitle: "主な個人開発プロジェクト",
      projects: {
        pokotype: "かな入力から文章単位の練習まで、音声で読み方を確認できる日本語タイピング練習ツール。",
        violetTalk: "音声認識・音声合成と VRM アバターを組み合わせ、リアルタイム字幕とリップシンクに対応した日本語会話練習アプリ。",
        yomori: "文書の取り込み、文字認識、文ごとの翻訳、語彙・文法解析に対応した日本語精読支援ツール。",
      },
      mirror: "ミラーサイト",
      profiles: { juejin: "掘金", xiaohongshu: "小紅書", yuque: "語雀" },
      interestsTitle: "技術的な関心領域",
      interests: [
        {
          title: "リアルタイム音声対話",
          description: "音声認識・言語モデル・音声合成を組み合わせたカスケード型と、エンドツーエンドの音声モデルを比較しています。通話録音をもとに、音声応答が始まるまでの遅延、話者交替のタイミング、割り込み後の会話の自然さを評価します。",
        },
        {
          title: "AI インフラとモデル",
          description: "負荷試験と分散トレースで、最初のトークンが返るまでの時間（TTFT）とスループットを分析しています。SGLang を使った推論環境の構築、複数モデルへのリクエストの振り分け、障害時の切り替えも研究しています。",
        },
        {
          title: "エージェント開発",
          description: "MCP で外部ツールに接続し、A2A でエージェント間のタスク委譲を行います。人による承認や処理の中断を挟んでも、文脈を維持したまま長時間タスクを再開できる仕組みを研究しています。",
        },
        {
          title: "AI ショートドラマ",
          description: "脚本を絵コンテに落とし込み、キャラクターの三面図と音声サンプルを使ってカット間で外見や声質を統一します。編集では、会話の切り返しで視線の向きや動作が自然につながるかを確認します。",
        },
      ],
      contactTitle: "連絡先",
      email: "メール",
    },
  },
};

export function getPageMessages(locale: Locale): PageMessages {
  return messages[locale];
}
