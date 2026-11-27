import { ref, computed } from 'vue'

// Współdzielony stan czatu między stronami a oknem ChatWindow
const conversationsList = ref([])
const showChat = ref(false)
const activeChat = ref(null)
const messages = ref([])
const tempItem = ref(null)

export function useChat() {
  const client = useSupabaseClient()
  let globalChannel = null

  // 1. Pobieranie listy konwersacji użytkownika
  async function loadConversations(userId) {
    if (!userId) return

    const { data, error } = await client.from('conversations').select(`
      id, created_at, user1_id, user2_id, item_id,
      items(id, name, image_path),
      p1:profiles!conversations_user1_id_fkey(name),
      p2:profiles!conversations_user2_id_fkey(name),
      messages(id, is_read, sender_id)
    `)
      .or(`user1_id.eq.${userId},user2_id.eq.${userId}`)
      .order('created_at', { ascending: false })

    if (error) {
      console.error("Błąd pobierania konwersacji", error)
      return
    }

    conversationsList.value = (data || []).map(c => ({
      ...c,
      other_user_name: c.user1_id === userId
        ? (c.p2?.name || 'Użytkownik')
        : (c.p1?.name || 'Użytkownik'),
      unread_count: c.messages ? c.messages.filter(m => !m.is_read && m.sender_id !== userId).length : 0
    }))
  }

  // 2. Otwieranie istniejącej rozmowy lub przygotowanie nowej dla danego ogłoszenia
  async function findOrCreateConversation(item, userId) {
    if (!item || !userId) return

    const { data, error } = await client.from('conversations')
      .select(`
        *,
        items(id, name, image_path),
        p1:profiles!conversations_user1_id_fkey(name),
        p2:profiles!conversations_user2_id_fkey(name)
      `)
      .eq('item_id', item.id)
      .or(`and(user1_id.eq.${userId},user2_id.eq.${item.user_id}),and(user1_id.eq.${item.user_id},user2_id.eq.${userId})`)
      .maybeSingle()

    if (!error && data) {
      tempItem.value = null
      activeChat.value = {
        ...data,
        other_user_name: data.user1_id === userId
          ? (data.p2?.name || 'Użytkownik')
          : (data.p1?.name || 'Użytkownik')
      }
      messages.value = await fetchMessages(data.id)
      await markMessagesAsRead(data.id, userId)
      handleMessagesRead(data.id)
      return data.id
    } else {
      tempItem.value = item
      activeChat.value = {
        items: item,
        other_user_name: item.profiles?.name || 'Nowa wiadomość',
        item_id: item.id
      }
      messages.value = []
      return null
    }
  }

  // 3. Pobieranie historii wiadomości w wybranej rozmowie
  async function fetchMessages(conversationId) {
    const { data, error } = await client
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })

    if (error) {
      console.error("Błąd pobierania wiadomości:", error)
      return []
    }
    return data || []
  }

  // 4. Oznaczanie wiadomości jako przeczytane
  async function markMessagesAsRead(conversationId, userId) {
    await client.from('messages')
      .update({ is_read: true })
      .eq('conversation_id', conversationId)
      .neq('sender_id', userId)
  }

  // 5. Tworzenie konwersacji (przy pierwszej wiadomości) oraz zapis wiadomości
  async function sendMessage({ senderId, content, messageId }) {
    let activeConvId = activeChat.value?.id

    if (tempItem.value && !activeConvId) {
      const { data, error } = await client
        .from('conversations')
        .insert({
          item_id: tempItem.value.id,
          user1_id: senderId,
          user2_id: tempItem.value.user_id
        })
        .select('id')
        .single()

      if (error) throw error
      activeConvId = data.id
      activeChat.value.id = activeConvId
      tempItem.value = null
      await loadConversations(senderId)
    }

    const { error: msgError } = await client.from('messages').insert({
      id: messageId,
      conversation_id: activeConvId,
      sender_id: senderId,
      content
    })

    if (msgError) throw msgError

    return activeConvId
  }

  // 6. Reset widoku aktywnej rozmowy (powrót do listy)
  function resetActiveChat() {
    activeChat.value = null
    messages.value = []
    tempItem.value = null
  }

  const totalUnread = computed(() => {
    return conversationsList.value.reduce((sum, chat) => sum + (chat.unread_count || 0), 0)
  })

  function handleMessagesRead(conversationId) {
    const chat = conversationsList.value.find(c => c.id === conversationId)
    if (chat) {
      chat.unread_count = 0
    }
  }

  function initGlobalNotifications(userId) {
    if (globalChannel) {
      client.removeChannel(globalChannel)
      globalChannel = null
    }

    globalChannel = client.channel('global-notifications').on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'messages'
    }, (payload) => {
      const newMessage = payload.new

      if (newMessage.sender_id !== userId) {
        const chat = conversationsList.value.find(c => c.id === newMessage.conversation_id)

        if (chat) {
          chat.unread_count = (chat.unread_count || 0) + 1
        } else {
          loadConversations(userId)
        }
      }
    }).subscribe()
  }

  function cleanupChat() {
    conversationsList.value = []
    showChat.value = false
    resetActiveChat()
    if (globalChannel) {
      client.removeChannel(globalChannel)
      globalChannel = null
    }
  }

  return {
    conversationsList,
    showChat,
    activeChat,
    messages,
    totalUnread,
    loadConversations,
    findOrCreateConversation,
    fetchMessages,
    markMessagesAsRead,
    sendMessage,
    resetActiveChat,
    handleMessagesRead,
    initGlobalNotifications,
    cleanupChat
  }
}