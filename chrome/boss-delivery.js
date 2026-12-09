// Runs in the task tab's isolated world. Read the list or handle one job.
export async function deliverBossGreeting({ greeting, excludedCompanies, excludedKeywords, recruiterActivity, skipHeadhunters, expectedKeywords, descriptionKeywords, listCards, cardId, detailWaitMs, openedJob, closeChat, timing }) {
  const visible = element => Boolean(element?.getClientRects().length) &&
    !element.closest('[hidden], [aria-hidden="true"], [inert]') &&
    getComputedStyle(element).visibility === 'visible';
  const text = element => (element?.innerText ?? '').trim();
  const label = element => text(element).replace(/\s/g, '');
  const controls = 'button, a, [role="button"], .btn, .btn-send, .op-btn-chat';
  const uniqueControl = (root, name) => {
    const matches = [...root.querySelectorAll(controls)].filter(element =>
      visible(element) && label(element) === name &&
      !element.matches(':disabled, [aria-disabled="true"], .disabled, .btn-disabled, .is-disabled'));
    const outer = matches.filter(element => !matches.some(other => other !== element && other.contains(element)));
    return outer.length === 1 ? outer[0] : null;
  };
  const waitFor = async (read, timeout = timing.elementTimeoutMs) => {
    const deadline = Date.now() + timeout;
    do {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, Math.min(timing.elementPollMs, Math.max(0, deadline - Date.now()))));
    } while (Date.now() < deadline);
    return null;
  };
  const blockedBy = (value, rules) => rules.split(/[,，\n]/)
    .map(rule => rule.trim().toLowerCase()).filter(Boolean)
    .some(rule => value.toLowerCase().includes(rule));
  const canClick = element => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      .find(item => item.id !== 'resume-assistant-task-shield');
    return Boolean(hit && element.contains(hit));
  };
  if (!openedJob && location.pathname !== '/web/geek/jobs') return { status: 'unsupported' };
  const readCards = () => [...document.querySelectorAll('.job-card-box .job-name[href]')]
    .filter(visible)
    .map(link => ({
      id: link.pathname.match(/^\/job_detail\/([\w~-]+)\.html$/)?.[1],
      card: link.closest('.job-card-box'),
    }))
    .filter(({ id }) => id);
  const chatSelector = '.chat-dialog, .chat-window, .chat-conversation, .chat-container, .zp-start-chat-greet-dialog, .zp-start-chat-block-dialog';
  const findChat = () => [...document.querySelectorAll(
    `${chatSelector}, [role="dialog"]:has(textarea, [contenteditable="true"])`,
  )].filter(visible);
  if (closeChat) {
    const dialogs = findChat();
    if (!dialogs.length) return true;
    const closes = [...new Set(dialogs.flatMap(dialog => [...dialog.querySelectorAll(
      '.btn-close, .dialog_close, .icon-close, .ui-icon-close, .zp-icon-close, .zp-start-chat-greet-close, .zp-start-chat-block-close, [aria-label="关闭"], [aria-label="Close"]',
    )]))].filter(visible);
    const outer = closes.filter(control => !closes.some(other => other !== control && other.contains(control)));
    if (outer.length !== 1 || !canClick(outer[0])) return false;
    outer[0].click();
    return Boolean(await waitFor(() => !findChat().length, timing.closeChatTimeoutMs));
  }
  if (listCards) {
    return await waitFor(() => {
      const ids = [...new Set(readCards().map(({ id }) => id))];
      return ids.length ? ids : null;
    }) ?? [];
  }
  if (!greeting) return { status: 'no-greeting' };

  const activeSelector = '.job-card-wrap.active, .job-card-box.active, .job-card-box.selected, .job-card-wrapper.active, .job-card-wrapper.selected';
  const detailSelector = '.job-detail-box, .job-detail, .job-detail-section, .job-detail-container, .job-detail-wrap, .job-detail-content';
  const companySelector = '.job-card-footer .boss-info .boss-name, .job-card-footer .company-detail-area .boss-name, .company-name, .boss-company';
  const descriptionSelector = '.job-detail-body .desc, .job-detail-body .job-description, .job-sec-text';
  const detailSignature = detail => [
    label(detail?.querySelector('.job-detail-info .job-name, .job-name, .job-title, h1')),
    label(detail?.querySelector('.company-name, .boss-company')),
    label(detail?.querySelector(descriptionSelector)),
  ].join('\n');
  let switchedCard = false;
  let previousDetail = '';
  if (!openedJob) {
    if (!cardId) return { status: 'card-unavailable' };
    const target = await waitFor(() => readCards().find(({ id }) => id === cardId)?.card);
    if (!target) return { status: 'card-unavailable' };
    switchedCard = !target.closest(activeSelector);
    previousDetail = detailSignature(uniqueControl(document, '立即沟通')?.closest(detailSelector));
    target.scrollIntoView({ block: 'nearest' });
    target.click();
    await new Promise(resolve => setTimeout(resolve, detailWaitMs));
  }

  let missing = 'contact-missing';
  const readJob = () => {
    const contact = uniqueControl(document, '立即沟通');
    if (!contact) {
      missing = 'contact-missing';
      return null;
    }
    const detail = contact.closest(detailSelector);
    const title = text(detail?.querySelector('.job-detail-info .job-name, .job-name, .job-title, h1'));
    if (!title) {
      missing = 'title-missing';
      return null;
    }
    const jobId = contact.getAttribute('ka')?.match(/(?:^|_)job_list_chat_([\w~-]+)$/)?.[1];
    const card = readCards().find(({ id }) => id === cardId)?.card;
    const detailCompany = text(detail.querySelector('.company-name, .boss-company'));
    const cardCompany = text(card?.querySelector(companySelector));
    if (!card || (jobId
      ? jobId !== cardId
      : !card.closest(activeSelector) ||
        label(card.querySelector('.job-name, .job-title')) !== title.replace(/\s/g, '') ||
        !detailCompany || detailCompany !== cardCompany ||
        (switchedCard && previousDetail === detailSignature(detail)))) {
      missing = 'detail-mismatch';
      return null;
    }
    const company = detailCompany || cardCompany;
    if (!company) {
      missing = 'company-missing';
      return null;
    }
    const description = text(detail.querySelector(descriptionSelector));
    const recruiterRole = text(detail.querySelector('.job-boss-info .boss-info-attr'))
      .split(/[·・]/).at(-1).trim();
    return { contact, title, company, description, detail, recruiterRole };
  };
  const job = openedJob ?? await waitFor(readJob);
  if (!job) return { status: missing };
  const { contact, title, company, description, detail, recruiterRole } = job;
  const activityGroups = [
    ['today', /^(?:(?:当前|目前)?在线|刚刚|今日|今天|\d+(?:分钟|小时)前)(?:活跃)?$/],
    ['threeDays', /^(?:昨天|近[1-3](?:天|日)|[1-3](?:天|日)(?:内|前))活跃$/],
    ['weekRest', /^(?:本周活跃|近[一1]周活跃|[一1]周内活跃|[4-7](?:天|日)(?:内|前)活跃)$/],
    ['month', /^(?:近期活跃|本月活跃|近[一1]个?月活跃|[一1]个?月内活跃|(?:[89]|[12]\d|30)(?:天|日)(?:内|前)活跃|[2-4]周(?:内|前)活跃)$/],
    ['older', /^(?:长期未活跃|不活跃|[一二三四五六七八九十\d]+个?月前活跃|半年前活跃|[一二三四五六七八九十\d]+年前活跃|超过(?:[一1]个?月|30天|30日)未活跃)$/],
  ];
  const activityGroup = value => {
    const normalized = value.normalize('NFKC').replace(/\s/g, '').replace(/^(?:HR)?活跃(?:状态|时间)?[:：]/i, '');
    return activityGroups.find(([, pattern]) => pattern.test(normalized))?.[0] ?? 'unknown';
  };
  const readActivity = () => {
    const badges = [...detail.querySelectorAll(
      '.boss-active-time, .job-boss-info .boss-online-tag, .job-boss-info [title], .job-boss-info [aria-label]',
    )].filter(visible);
    let raw = '';
    for (const badge of badges) {
      for (const value of [text(badge), badge.title, badge.getAttribute('aria-label')]) {
        if (!value?.trim()) continue;
        if (activityGroup(value) !== 'unknown') return value.trim();
        if (badge.matches('.boss-active-time, .boss-online-tag') && !raw) raw = value.trim();
      }
    }
    return raw;
  };
  const activity = openedJob ? '' : await waitFor(readActivity, timing.activityTimeoutMs) ?? '';
  const group = activityGroup(activity);
  let enteredChat = false;
  let matchedTitleKeywords = [], matchedDescriptionKeywords = [];
  const result = status => ({ status, title, company, description, recruiterRole, activity, activityGroup: group, enteredChat, matchedTitleKeywords, matchedDescriptionKeywords });
  if (!openedJob && skipHeadhunters && recruiterRole.replace(/\s/g, '') === '猎头顾问') {
    return result('headhunter-excluded');
  }
  if (!openedJob && (blockedBy(company, excludedCompanies) || blockedBy(title, excludedKeywords))) return result('excluded');
  if (!openedJob) {
    const normalizeKeyword = value => value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const keywords = (expectedKeywords ?? '').split(/[,，\n]/).map(keyword => keyword.trim()).filter(keyword => normalizeKeyword(keyword));
    matchedTitleKeywords = keywords.filter(keyword => normalizeKeyword(title).includes(normalizeKeyword(keyword)));
    if (!matchedTitleKeywords.length) {
      return result('title-keyword-not-matched');
    }
    const descriptionTerms = (descriptionKeywords ?? '').split(/[,，\n]/).map(keyword => keyword.trim()).filter(keyword => normalizeKeyword(keyword));
    matchedDescriptionKeywords = descriptionTerms.filter(keyword => normalizeKeyword(description).includes(normalizeKeyword(keyword)));
    if (descriptionTerms.length && !matchedDescriptionKeywords.length) {
      return result('description-keyword-not-matched');
    }
  }
  if (!openedJob && recruiterActivity && !recruiterActivity.includes(group)) return result('activity-excluded');

  if (!openedJob) {
    const canContact = () => {
      const current = readJob();
      return current?.contact === contact && current.title === title && current.company === company &&
        current.description === description && current.recruiterRole === recruiterRole && canClick(contact);
    };
    if (findChat().length || !canContact()) return result('unsupported');
    // Return the verified job before this click can replace the document.
    setTimeout(() => {
      if (canContact()) contact.click();
    }, timing.contactClickDelayMs);
    return result('contact-opened');
  }

  const chat = await waitFor(() => findChat().find(dialog =>
    dialog.querySelector('[contenteditable="true"], textarea') ||
    dialog.matches('.chat-container') || dialog.querySelector('.friend-content.selected .last-msg .message-status')));
  if (!chat) return result('chat-not-loaded');
  enteredChat = true;

  const selectedFriend = () => {
    const selected = [...chat.querySelectorAll('.friend-content.selected')].filter(visible);
    return selected.length === 1 ? selected[0] : null;
  };
  const matchesCompany = friend => {
    const name = friend?.querySelector('.name-box .name-text')?.nextElementSibling;
    const value = text(name);
    if (!value) return false;
    const prefix = value.replace(/(?:\.{3}|…)+$/, '').trim();
    return value === company || (prefix !== value && prefix.length >= 4 && company.startsWith(prefix));
  };
  const sentPreview = friend => {
    const status = friend?.querySelector('.last-msg .message-status');
    return Boolean(status?.matches('.status-delivery, .status-read') || /\[(送达|已读|未读)\]/.test(text(status)));
  };
  const fullChat = chat.matches('.chat-container');
  let initialFriend;
  let historyMissing = 'history-unknown';
  const outbound = () => [...chat.querySelectorAll(
    '.message-item.self, .message-item.is-self, .message-item.message-right, .message-item.my-message, [data-direction="outgoing"]',
  )].filter(visible);
  const history = await waitFor(() => {
    if (fullChat) {
      const friend = selectedFriend();
      if (!friend) {
        historyMissing = 'conversation-missing';
        return null;
      }
      if (sentPreview(friend)) return 'existing';
      if (!matchesCompany(friend)) {
        historyMissing = 'conversation-company-mismatch';
        return null;
      }
      historyMissing = 'history-unknown';
      if (!outbound().length && /^您正在与Boss.+沟通$/.test(label(friend.querySelector('.last-msg-text')))) {
        initialFriend = friend;
        return 'empty';
      }
      return null;
    }
    if (outbound().length) return 'existing';
    const empty = [...chat.querySelectorAll('.chat-empty, .message-empty, .no-message, .empty-message, [role="status"]')]
      .some(item => visible(item) && /^(暂无聊天记录|暂无消息|暂无沟通记录|还没有消息)[。！!]?$/.test(label(item)));
    const messages = [...chat.querySelectorAll('.message-item, [data-message-id]')].some(visible);
    return empty && !messages ? 'empty' : null;
  });
  if (history === 'existing') return result('existing');
  if (history !== 'empty') return result(historyMissing);

  const editorSelector = fullChat
    ? '.chat-editor #chat-input[contenteditable="true"]'
    : 'textarea, [contenteditable="true"]';
  const editor = await waitFor(() => {
    const editors = [...chat.querySelectorAll(editorSelector)].filter(candidate =>
      visible(candidate) && !candidate.matches(':disabled, [readonly], [aria-disabled="true"]'));
    return editors.length === 1 ? editors[0] : null;
  });
  if (!editor) return result('editor-unavailable');

  const normalizeMessage = value => value.replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const draft = () => normalizeMessage(editor.value ?? text(editor));
  const expected = normalizeMessage(greeting);
  if (draft()) return result('editor-has-draft');
  editor.focus();
  if (editor instanceof HTMLTextAreaElement) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, greeting);
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: greeting }));
  } else {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection.removeAllRanges();
    selection.addRange(range);
    // The native editing command raises the input event used to enable Send.
    if (!document.execCommand('insertText', false, greeting) && !draft()) {
      editor.textContent = greeting;
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: greeting }));
    }
  }
  if (!await waitFor(() => editor.isConnected && draft() === expected, timing.draftTimeoutMs)) {
    return result('editor-fill-failed');
  }
  const send = await waitFor(() => {
    const scope = fullChat ? editor.closest('.chat-editor')?.querySelector('.chat-op') : chat;
    return scope && uniqueControl(scope, '发送');
  });
  if (!send || (fullChat && !send.matches('button.btn-send')) || !canClick(send)) {
    return result('send-control-unavailable');
  }
  if ((fullChat && (selectedFriend() !== initialFriend || sentPreview(initialFriend))) || outbound().length) {
    return result('history-unknown');
  }
  if (!editor.isConnected || draft() !== expected) return result('editor-fill-failed');
  send.click();
  return result('sent');
}
