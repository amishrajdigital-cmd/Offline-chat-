import { el } from "../utils/helpers.js";
import { iconEl } from "../utils/icons.js";

export function Sidebar(app) {
  const state = app.state;
  const sidebar = el("aside", { class: "sidebar", attrs: { "aria-label": "Navigation" } });

  const newChatBtn = el(
    "button",
    { class: "btn-new", type: "button", onClick: () => app.newChat() },
    [iconEl("plus", 16), "New chat"]
  );

  const searchInput = el("input", {
    type: "search",
    placeholder: "Search conversations",
    value: state.searchQuery,
    attrs: { "aria-label": "Search conversations" },
  });
  searchInput.addEventListener("input", (e) => app.setSearch(e.target.value));

  const list = el("div", { class: "conversation-list", attrs: { role: "list" } });
  const filtered = state.conversations.filter((c) =>
    c.title.toLowerCase().includes((state.searchQuery || "").toLowerCase())
  );

  if (!filtered.length) {
    list.append(
      el("p", {
        class: "empty-state",
        text: state.searchQuery ? "No matching chats." : "No conversations yet.",
        attrs: { style: "padding:1rem 0.5rem;font-size:0.85rem" },
      })
    );
  }

  for (const conv of filtered) {
    const active = conv.id === state.activeConversationId;
    const item = el("div", {
      class: `conversation-item${active ? " active" : ""}`,
      attrs: { role: "listitem" },
    });

    const titleBtn = el("button", {
      class: "conv-title",
      type: "button",
      text: conv.title,
      attrs: { style: "background:none;border:none;text-align:left;padding:0" },
      onClick: () => app.openConversation(conv.id),
    });
    titleBtn.classList.add("conv-title");

    const actions = el("div", { class: "conv-actions" });
    actions.append(
      el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          attrs: { title: "Rename", "aria-label": "Rename conversation" },
          onClick: (e) => {
            e.stopPropagation();
            app.renameConversation(conv);
          },
        },
        [iconEl("edit", 15)]
      ),
      el(
        "button",
        {
          class: "icon-btn danger",
          type: "button",
          attrs: { title: "Delete", "aria-label": "Delete conversation" },
          onClick: (e) => {
            e.stopPropagation();
            app.deleteConversation(conv);
          },
        },
        [iconEl("trash", 15)]
      )
    );

    item.append(titleBtn, actions);
    list.append(item);
  }

  const footer = el("nav", { class: "sidebar-footer", attrs: { "aria-label": "App sections" } });
  const navItems = [
    { view: "models", label: "Models", icon: "cpu" },
    { view: "settings", label: "Settings", icon: "settings" },
    { view: "about", label: "About RAJ AI", icon: "info" },
  ];
  for (const item of navItems) {
    footer.append(
      el(
        "button",
        {
          class: `nav-link${state.view === item.view ? " active" : ""}`,
          type: "button",
          onClick: () => app.setView(item.view),
        },
        [iconEl(item.icon, 17), item.label]
      )
    );
  }

  sidebar.append(
    el("div", { class: "sidebar-header" }, [
      el("div", { class: "brand" }, [
        el("span", { class: "brand-logo", text: "R" }),
        "RAJ AI",
      ]),
      newChatBtn,
    ]),
    el("div", { class: "sidebar-search" }, [searchInput]),
    list,
    footer
  );

  return sidebar;
}
