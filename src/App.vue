<script setup lang="ts">
import MainLayout from './components/MainLayout.vue';
import { Pages, useGlobalState } from './composables/app-state';
import AutoQuestView from './pages/AutoQuestView.vue';
import HomeView from './pages/HomeView.vue';
import Playground from './pages/Playground.vue';

const appState = useGlobalState();
const { page } = appState;

</script>

<template>
  <MainLayout>
    <AutoQuestView v-show="page === Pages.AUTO_QUEST"/>
    <HomeView v-show="page === Pages.HOME"/>
    <Playground v-show="page === Pages.PLAYGROUND"/>
  </MainLayout>
</template>

<style>
/* Global styles are managed by Tailwind CSS */
</style>