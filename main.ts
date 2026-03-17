import {
  App,
  Editor,
  MarkdownView,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  Menu,
  requestUrl,
} from "obsidian";

// ── Settings ────────────────────────────────────────────────────────────────

interface ClaudeAssistantSettings {
  apiKey: string;
  model: string;
  maxTokens: number;
  customPrompt: string;
}

const DEFAULT_SETTINGS: ClaudeAssistantSettings = {
  apiKey: "",
  model: "claude-sonnet-4-6-20250514",
  maxTokens: 4096,
  customPrompt: "",
};

const AVAILABLE_MODELS = [
  { value: "claude-sonnet-4-6-20250514", label: "Claude Sonnet 4.6" },
  { value: "claude-opus-4-6-20250514", label: "Claude Opus 4.6" },
  { value: "claude-haiku-4-5-20251001", label: "Claude Haiku 4.5" },
];

// ── Prompt Templates ────────────────────────────────────────────────────────

type ActionType = "rewrite" | "summarize" | "expand" | "explain" | "custom";

function getSystemPrompt(action: ActionType, customPrompt?: string): string {
  const prompts: Record<string, string> = {
    rewrite:
      "You are a writing assistant inside Obsidian. Rewrite the user's selected text to improve clarity, grammar, and flow while preserving the original meaning and tone. Return ONLY the rewritten text with no preamble or explanation.",
    summarize:
      "You are a writing assistant inside Obsidian. Summarize the user's selected text concisely, capturing all key points. Return ONLY the summary with no preamble or explanation. Use markdown formatting where appropriate.",
    expand:
      "You are a writing assistant inside Obsidian. Expand on the user's selected text by adding more detail, examples, and depth while maintaining the same style and voice. Return ONLY the expanded text with no preamble or explanation.",
    explain:
      "You are a writing assistant inside Obsidian. Explain the user's selected text in simpler terms as if teaching someone unfamiliar with the topic. Return ONLY the explanation with no preamble or explanation of what you're doing.",
    custom:
      customPrompt ||
      "You are a helpful writing assistant inside Obsidian. Follow the user's instructions precisely. Return ONLY the result with no preamble.",
  };
  return prompts[action];
}

// ── Claude API Call ─────────────────────────────────────────────────────────

async function callClaude(
  apiKey: string,
  model: string,
  maxTokens: number,
  systemPrompt: string,
  userMessage: string
): Promise<string> {
  const response = await requestUrl({
    url: "https://api.anthropic.com/v1/messages",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: userMessage,
        },
      ],
    }),
  });

  if (response.status !== 200) {
    const errorBody = response.json;
    throw new Error(
      `Claude API error (${response.status}): ${errorBody?.error?.message || "Unknown error"}`
    );
  }

  const data = response.json;
  if (data.content && data.content.length > 0 && data.content[0].type === "text") {
    return data.content[0].text;
  }
  throw new Error("Unexpected response format from Claude API");
}

// ── Main Plugin ─────────────────────────────────────────────────────────────

export default class ClaudeInlineAssistantPlugin extends Plugin {
  settings: ClaudeAssistantSettings = DEFAULT_SETTINGS;

  async onload() {
    await this.loadSettings();

    // Register commands for each action
    this.addCommand({
      id: "claude-rewrite",
      name: "Rewrite selection",
      icon: "pencil",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        this.runAction(editor, "rewrite");
      },
    });

    this.addCommand({
      id: "claude-summarize",
      name: "Summarize selection",
      icon: "align-left",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        this.runAction(editor, "summarize");
      },
    });

    this.addCommand({
      id: "claude-expand",
      name: "Expand selection",
      icon: "expand",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        this.runAction(editor, "expand");
      },
    });

    this.addCommand({
      id: "claude-explain",
      name: "Explain selection",
      icon: "help-circle",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        this.runAction(editor, "explain");
      },
    });

    this.addCommand({
      id: "claude-custom",
      name: "Custom prompt on selection",
      icon: "message-square",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        this.runAction(editor, "custom");
      },
    });

    // Register right-click context menu on editor
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor) => {
        const selection = editor.getSelection();
        if (!selection) return;

        menu.addSeparator();

        menu.addItem((item) => {
          item
            .setTitle("Claude: Rewrite")
            .setIcon("pencil")
            .onClick(() => this.runAction(editor, "rewrite"));
        });

        menu.addItem((item) => {
          item
            .setTitle("Claude: Summarize")
            .setIcon("align-left")
            .onClick(() => this.runAction(editor, "summarize"));
        });

        menu.addItem((item) => {
          item
            .setTitle("Claude: Expand")
            .setIcon("expand")
            .onClick(() => this.runAction(editor, "expand"));
        });

        menu.addItem((item) => {
          item
            .setTitle("Claude: Explain")
            .setIcon("help-circle")
            .onClick(() => this.runAction(editor, "explain"));
        });

        menu.addItem((item) => {
          item
            .setTitle("Claude: Custom prompt")
            .setIcon("message-square")
            .onClick(() => this.runAction(editor, "custom"));
        });
      })
    );

    // Add settings tab
    this.addSettingTab(new ClaudeAssistantSettingTab(this.app, this));
  }

  async runAction(editor: Editor, action: ActionType) {
    const selection = editor.getSelection();

    if (!selection || selection.trim().length === 0) {
      new Notice("Please select some text first.");
      return;
    }

    if (!this.settings.apiKey) {
      new Notice("Please set your Claude API key in the plugin settings.");
      return;
    }

    // Show loading notice
    const loadingNotice = new Notice(`Claude is ${action === "rewrite" ? "rewriting" : action === "summarize" ? "summarizing" : action === "expand" ? "expanding" : action === "explain" ? "explaining" : "processing"}...`, 0);

    try {
      const systemPrompt = getSystemPrompt(action, this.settings.customPrompt);

      let userMessage = selection;
      if (action === "custom" && this.settings.customPrompt) {
        userMessage = `Instructions: ${this.settings.customPrompt}\n\nText:\n${selection}`;
      }

      const result = await callClaude(
        this.settings.apiKey,
        this.settings.model,
        this.settings.maxTokens,
        systemPrompt,
        userMessage
      );

      // Replace the selection with the result
      editor.replaceSelection(result);

      loadingNotice.hide();
      new Notice(`Text ${action === "rewrite" ? "rewritten" : action === "summarize" ? "summarized" : action === "expand" ? "expanded" : action === "explain" ? "explained" : "processed"} successfully!`);
    } catch (error) {
      loadingNotice.hide();
      console.error("Claude Inline Assistant error:", error);
      new Notice(`Error: ${error instanceof Error ? error.message : "Unknown error occurred"}`);
    }
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

// ── Settings Tab ────────────────────────────────────────────────────────────

class ClaudeAssistantSettingTab extends PluginSettingTab {
  plugin: ClaudeInlineAssistantPlugin;

  constructor(app: App, plugin: ClaudeInlineAssistantPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Claude Inline Assistant Settings" });

    // API Key
    new Setting(containerEl)
      .setName("API Key")
      .setDesc("Your Anthropic API key. Get one at console.anthropic.com")
      .addText((text) =>
        text
          .setPlaceholder("sk-ant-...")
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.saveSettings();
          })
      )
      .then((setting) => {
        const inputEl = setting.controlEl.querySelector("input");
        if (inputEl) {
          inputEl.type = "password";
          inputEl.style.width = "300px";
        }
      });

    // Model Selection
    new Setting(containerEl)
      .setName("Model")
      .setDesc("Which Claude model to use for requests")
      .addDropdown((dropdown) => {
        for (const model of AVAILABLE_MODELS) {
          dropdown.addOption(model.value, model.label);
        }
        dropdown.setValue(this.plugin.settings.model);
        dropdown.onChange(async (value) => {
          this.plugin.settings.model = value;
          await this.plugin.saveSettings();
        });
      });

    // Max Tokens
    new Setting(containerEl)
      .setName("Max Tokens")
      .setDesc("Maximum number of tokens in Claude's response (default: 4096)")
      .addText((text) =>
        text
          .setPlaceholder("4096")
          .setValue(String(this.plugin.settings.maxTokens))
          .onChange(async (value) => {
            const parsed = parseInt(value, 10);
            if (!isNaN(parsed) && parsed > 0) {
              this.plugin.settings.maxTokens = parsed;
              await this.plugin.saveSettings();
            }
          })
      );

    // Custom Prompt
    new Setting(containerEl)
      .setName("Custom Prompt")
      .setDesc(
        'Default instructions for the "Custom prompt" command. You can change this anytime.'
      )
      .addTextArea((text) => {
        text
          .setPlaceholder(
            "e.g., Translate the following text to Spanish..."
          )
          .setValue(this.plugin.settings.customPrompt)
          .onChange(async (value) => {
            this.plugin.settings.customPrompt = value;
            await this.plugin.saveSettings();
          });
        text.inputEl.rows = 4;
        text.inputEl.style.width = "100%";
      });

    // Usage instructions
    containerEl.createEl("h3", { text: "How to use" });
    const instructionsEl = containerEl.createEl("div");
    instructionsEl.innerHTML = `
      <ol>
        <li><strong>Select text</strong> in any note</li>
        <li><strong>Right-click</strong> to see Claude options in the context menu, or use the <strong>Command Palette</strong> (Ctrl/Cmd + P)</li>
        <li>Choose an action:
          <ul>
            <li><strong>Rewrite</strong> — Improve clarity and grammar</li>
            <li><strong>Summarize</strong> — Condense to key points</li>
            <li><strong>Expand</strong> — Add detail and depth</li>
            <li><strong>Explain</strong> — Simplify for understanding</li>
            <li><strong>Custom prompt</strong> — Use your own instructions</li>
          </ul>
        </li>
        <li>The selected text will be <strong>replaced</strong> with Claude's response</li>
      </ol>
      <p><em>Tip: You can undo any replacement with Ctrl/Cmd + Z</em></p>
    `;
  }
}
