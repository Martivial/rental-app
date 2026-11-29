<template>
<div v-show="isVisible" class="fixed inset-0 sm:inset-auto sm:bottom-4 sm:right-4 w-full sm:w-[390px] h-full sm:h-[620px] bg-white sm:rounded-2xl shadow-2xl border border-slate-300 z-[10020] flex flex-col overflow-hidden">
  <header class="h-16 border-b flex items-center justify-between px-4 bg-white flex-shrink-0">
    <div class="flex items-center gap-2 min-w-0">
      <button v-if="activeChat" @click="closeChat" class="text-slate-500 hover:text-slate-800">
        <ArrowLeft :size="19"/>
      </button>
      <div class="min-w-0">
        <p class="font-bold text-sm text-slate-800 truncate">
        {{ activeChat ? 'Wiadomości' : 'Konwersacje' }}
        </p>
      </div>
    </div>
    <button @click="$emit('close')" class="text-slate-400 hover:text-slate-800">
      <X :size="19"/>
    </button>
  </header>

  <!-- LISTA ROZMÓW -->
  <section v-if="!activeChat" class="flex-1 overflow-y-auto bg-slate-50">
    <div v-if="!conversations.length" class="h-full flex items-center justify-center text-sm text-slate-400">
      Brak rozmów
    </div>

    <div v-for="chat in conversations" :key="chat.id"
      @click="openConversation(chat)"
      class="flex items-center gap-3 p-4 bg-white border-b hover:bg-slate-50 transition-colors cursor-pointer">

      <div class="relative shrink-0">
        <div class="w-12 h-12 rounded-2xl bg-slate-100 overflow-hidden flex items-center justify-center border border-slate-100">
          <img v-if="chat.items?.image_path"
            :src="getImageUrl(chat.items.image_path)"
            class="w-full h-full object-cover">
          <Hammer v-else :size="22" class="text-slate-300"/>
        </div>

        <span v-if="chat.unread_count > 0" 
          class="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-5 h-5 flex items-center justify-center rounded-full shadow-md ring-2 ring-white">
          {{ chat.unread_count }}
        </span>
      </div>

      <div class="flex-1 min-w-0">
        <div class="flex items-center justify-between gap-2 mb-1">
          <p :class="['font-bold text-sm truncate', chat.unread_count > 0 ? 'text-slate-900 font-extrabold' : 'text-slate-800']">
            {{ chat.items?.name || 'Przedmiot' }}
          </p>
          <span class="text-[11px] text-slate-400 shrink-0">
            {{ formatDate(chat.created_at) }}
          </span>
        </div>

        <p :class="['text-xs truncate', chat.unread_count > 0 ? 'text-slate-900 font-semibold' : 'text-slate-500']">
          {{ chat.other_user_name }}
        </p>
      </div>
    </div>
  </section>

  <!-- OKNO AKTYWNEJ ROZMOWY -->
  <section v-else class="flex-1 flex flex-col min-h-0 bg-slate-50">
    <div class="p-3 bg-white border-b flex gap-3 items-center">
      <div class="w-10 h-10 rounded-lg bg-slate-100 overflow-hidden flex items-center justify-center">
        <img v-if="activeChat.items?.image_path"
          :src="getImageUrl(activeChat.items.image_path)"
          class="w-full h-full object-cover">
        <Hammer v-else :size="18" class="text-slate-300"/>
      </div>

      <div class="min-w-0">
        <p class="font-bold text-xs text-slate-800 truncate">
          {{ activeChat.items?.name }}
        </p>
        <p class="text-[11px] text-slate-400">
          {{ activeChat.other_user_name }}
        </p>
      </div>
    </div>

    <!-- WIADOMOŚCI -->
    <div ref="messagesContainer" class="flex-1 overflow-y-auto p-4 space-y-3">
      <div v-if="loadingMessages" class="text-center text-xs text-slate-400">
        Ładowanie...
      </div>

      <div v-for="msg in messages" :key="msg.id" :class="msg.sender_id === userId ? 'flex justify-start' : 'flex justify-end'">
        <div :class="[
          'max-w-[75%] px-4 py-3 rounded-2xl text-sm shadow-sm',
          msg.sender_id === userId
          ? 'bg-green-600 text-white rounded-bl-none'
          : 'bg-white border text-slate-800 rounded-br-none'
        ]">
          <p>{{ msg.content }}</p>
          <span :class="[
            'block text-[10px] mt-1',
            msg.sender_id === userId
            ? 'text-green-100'
            : 'text-slate-400'
          ]">{{ formatDate(msg.created_at) }}
          </span>
        </div>
      </div>
    </div>

    <!-- INPUT -->
    <div class="p-3 bg-white border-t flex gap-2">
      <input
        v-model="newMessage"
        @keyup.enter="send"
        placeholder="Napisz wiadomość..."
        class="flex-1 bg-slate-100 rounded-xl px-4 text-sm outline-none focus:ring-2 focus:ring-green-500"
      >
      <button
        @click="send"
        :disabled="isSending"
        class="px-4 bg-green-600 text-white rounded-xl text-sm font-bold hover:bg-green-700 disabled:opacity-50">
        Wyślij
      </button>
    </div>
  </section>

</div>
</template>

<script setup>
import { ref, watch, nextTick, onUnmounted } from 'vue'
import { X, ArrowLeft, Hammer } from 'lucide-vue-next'
import { useChat } from '@/composables/useChat'
import { useItems } from '@/composables/useItems'

const props = defineProps({
  userId: { type: String, required: true },
  isVisible: { type: Boolean, default: false },
  initialConversations: { type: Array, default: () => [] }
})

const emit = defineEmits(['close', 'messages-read', 'conversation-created'])

const client = useSupabaseClient()
const {
  activeChat,
  messages,
  fetchMessages,
  markMessagesAsRead,
  sendMessage,
  resetActiveChat
} = useChat()
const { getImageUrl } = useItems()

const conversations = ref(props.initialConversations)
const newMessage = ref('')
const loadingMessages = ref(false)
const isSending = ref(false)
const messagesContainer = ref(null)
let channel = null

watch(() => props.initialConversations, (newList) => {
  conversations.value = newList
}, { immediate: true })

// Gdy activeChat zostanie otwarty z zewnątrz (np. ze strony ogłoszenia), podpinamy WebSocket i scrollujemy
watch(() => activeChat.value?.id, async (newId) => {
  if (newId) {
    await scrollBottom()
    subscribe(newId)
  }
})

const formatDate = date => {
  if (!date) return ''
  const d = new Date(date)
  const now = new Date()

  const time = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })

  // Sprawdzenie czy to dzisiaj
  const isToday = d.toDateString() === now.toDateString()
  if (isToday) return time

  // Sprawdzenie czy to wczoraj
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (d.toDateString() === yesterday.toDateString()) {
    return `Wczoraj, ${time}`
  }

  // Starsze wiadomości (dzień.miesiąc + godzina)
  const dayMonth = d.toLocaleDateString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' })
  })

  return `${dayMonth}, ${time}`
}

const scrollBottom = async () => {
  await nextTick()
  if (messagesContainer.value) messagesContainer.value.scrollTop = messagesContainer.value.scrollHeight
}

const openConversation = async (chat) => {
  if (!props.userId) {
    alert("Trwa ładowanie wiadomości, odczekaj chwilę")
    return
  }

  chat.unread_count = 0
  activeChat.value = chat
  loadingMessages.value = true

  messages.value = await fetchMessages(chat.id)
  loadingMessages.value = false

  await scrollBottom()
  markMessagesAsRead(chat.id, props.userId)
  subscribe(chat.id)

  emit('messages-read', chat.id)
}

const subscribe = id => {
  if (channel) client.removeChannel(channel)

  channel = client.channel('chat-' + id).on('postgres_changes', {
    event: 'INSERT',
    schema: 'public',
    table: 'messages',
    filter: `conversation_id=eq.${id}`
  }, payload => {
    if (!messages.value.find(m => m.id === payload.new.id)) {
      messages.value.push(payload.new)
      scrollBottom()
    }
  }).subscribe()
}

const send = async () => {
  if (!props.userId) {
    alert("Trwa ładowanie sesji, spróbuj ponownie za chwilę")
    return
  }
  if (!newMessage.value.trim() || isSending.value) return

  const text = newMessage.value.trim()
  newMessage.value = ''
  isSending.value = true

  const tempId = crypto.randomUUID()
  const isNewConversation = !activeChat.value?.id

  messages.value.push({
    id: tempId,
    conversation_id: activeChat.value?.id,
    sender_id: props.userId,
    content: text,
    created_at: new Date().toISOString()
  })
  scrollBottom()

  try {
    const finalConvId = await sendMessage({
      senderId: props.userId,
      content: text,
      messageId: tempId
    })

    if (isNewConversation && finalConvId) {
      subscribe(finalConvId)
      emit('conversation-created')
    }
  } catch (e) {
    console.error(e)
    alert('Nie udało się wysłać wiadomości')
  } finally {
    isSending.value = false
  }
}

const closeChat = () => {
  resetActiveChat()
  if (channel) {
    client.removeChannel(channel)
    channel = null
  }
}

onUnmounted(() => {
  if (channel) client.removeChannel(channel)
})
</script>