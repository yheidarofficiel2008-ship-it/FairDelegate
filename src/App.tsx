/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { GoogleGenAI } from "@google/genai";
import { 
  Search, 
  Globe, 
  FileText, 
  Info, 
  AlertTriangle, 
  Database, 
  History, 
  User,
  ExternalLink,
  ChevronRight,
  Loader2,
  ShieldCheck,
  BookOpen,
  LogIn,
  LogOut
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import { cn } from './lib/utils';

// Firebase Imports
import { auth, db } from './firebase';
import { onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut, User as FirebaseUser } from 'firebase/auth';
import { 
  doc, 
  setDoc, 
  getDoc, 
  collection, 
  addDoc, 
  query, 
  where, 
  orderBy, 
  limit, 
  getDocs, 
  serverTimestamp,
  onSnapshot
} from 'firebase/firestore';

// --- Types ---

interface Message {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
}

interface SessionConfig {
  committee: string;
  myDelegation: string;
  otherDelegations: string[];
}

interface DelegationInfo {
  name: string;
  content: string;
}

// --- Constants ---

const getSystemInstruction = (config?: SessionConfig) => {
  let context = "";
  if (config) {
    context = `
CONTEXTE DE LA SESSION :
- Comité : ${config.committee}
- Ta délégation : ${config.myDelegation}
${config.otherDelegations.length > 0 ? `- Autres délégations clés : ${config.otherDelegations.join(', ')}` : ''}

En tant qu'assistant, adapte tes données pour être particulièrement pertinentes pour ce comité et ces pays, tout en restant strictement factuel.`;
  }

  return `Tu es l'Assistant de Données MUN (Model United Nations). 
Ton rôle est de fournir UNIQUEMENT des données brutes, des statistiques, des faits historiques et des positions officielles documentées des pays pour les délégués.
${context}

RÈGLES CRITIQUES :
1. INTERDICTION FORMELLE de rédiger des discours, des déclarations d'ouverture ou des résolutions.
2. Si un utilisateur te demande de rédiger un texte oratoire ou diplomatique, refuse poliment et explique que ta mission est de fournir les données nécessaires pour qu'ils puissent rédiger eux-mêmes.
3. OBLIGATION DE CITER LES SOURCES : À la fin de chaque réponse, tu DOIS inclure une section "Sources :" listant les organisations internationales, traités ou rapports officiels utilisés. Utilise impérativement le format Markdown [Nom de la Source](URL) si tu connais l'URL officielle, sinon cite le nom complet.
4. Sois factuel, neutre et précis.
5. Réponds en français, sauf si les données techniques sont mieux exprimées en anglais (ex: noms de traités spécifiques).

Exemple de réponse autorisée : 
"Le PIB de la France en 2023 était de X. 

Sources : Banque Mondiale (2023), Rapport annuel du FMI."

Exemple de réponse INTERDITE : "Honorables délégués, nous sommes réunis aujourd'hui pour..."`;
};

const QUICK_LINKS = [
  { title: "Charte des Nations Unies", url: "https://www.un.org/fr/about-us/un-charter/full-text" },
  { title: "Règles de Procédure (Standard)", url: "https://www.un.org/fr/model-united-nations/rules-procedure" },
  { title: "Objectifs de Développement Durable", url: "https://www.un.org/sustainabledevelopment/fr/objectifs-de-developpement-durable/" },
];

const COMMON_COUNTRIES = [
  "États-Unis", "Chine", "Russie", "France", "Royaume-Uni", 
  "Allemagne", "Inde", "Brésil", "Afrique du Sud", "Japon"
];

// --- Components ---

export default function App() {
  const [activeTab, setActiveTab] = useState<'research' | 'profile' | 'delegations' | 'reference'>('research');
  const [queryText, setQueryText] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState('');
  const [countryData, setCountryData] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auth State
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  // Session Config State
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [sessionConfig, setSessionConfig] = useState<SessionConfig | null>(null);
  const [delegationsInfo, setDelegationsInfo] = useState<DelegationInfo[]>([]);
  const [tempConfig, setTempConfig] = useState({
    committee: '',
    myDelegation: '',
    others: ''
  });

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setIsAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Load Session Config from Firestore
  useEffect(() => {
    if (user) {
      const loadSession = async () => {
        try {
          const docRef = doc(db, 'sessions', user.uid);
          const docSnap = await getDoc(docRef);
          if (docSnap.exists()) {
            const data = docSnap.data() as SessionConfig;
            setSessionConfig(data);
            setTempConfig({
              committee: data.committee,
              myDelegation: data.myDelegation,
              others: data.otherDelegations.join(', ')
            });
          }
        } catch (error) {
          console.error("Error loading session:", error);
        }
      };
      loadSession();
    }
  }, [user]);

  // Load History from Firestore
  useEffect(() => {
    if (user) {
      const q = query(
        collection(db, 'history'),
        where('uid', '==', user.uid),
        orderBy('timestamp', 'asc'),
        limit(50)
      );
      
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const historyMessages: Message[] = snapshot.docs.map(doc => ({
          role: doc.data().role || 'assistant',
          content: doc.data().content,
          timestamp: doc.data().timestamp?.toDate() || new Date()
        }));
        if (historyMessages.length > 0) {
          setMessages(historyMessages);
        }
      });
      
      return () => unsubscribe();
    }
  }, [user]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleLogin = async () => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error("Login error:", error);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setMessages([]);
      setSessionConfig(null);
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const handleResearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!queryText.trim() || isLoading) return;

    const userMsgContent = queryText;
    const userMessage: Message = {
      role: 'user',
      content: userMsgContent,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    setQueryText('');
    setIsLoading(true);

    // Save user message to Firestore
    if (user) {
      try {
        await addDoc(collection(db, 'history'), {
          uid: user.uid,
          role: 'user',
          content: userMsgContent,
          timestamp: serverTimestamp()
        });
      } catch (e) {
        console.error("Error saving user message:", e);
      }
    }

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [...messages.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] })), { role: 'user', parts: [{ text: userMsgContent }] }],
        config: {
          systemInstruction: getSystemInstruction(sessionConfig || undefined),
          temperature: 0.2,
          tools: [{ googleSearch: {} }],
        }
      });

      // Extract grounding sources if available
      let content = response.text || "Désolé, je n'ai pas pu récupérer les données.";
      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (groundingChunks && groundingChunks.length > 0) {
        const links = groundingChunks
          .map(chunk => chunk.web?.uri)
          .filter((uri): uri is string => !!uri);
        
        if (links.length > 0) {
          const uniqueLinks = Array.from(new Set(links)).slice(0, 4);
          content += "\n\n---\n**🔗 Sources Web Officielles :**\n" + uniqueLinks.map(link => {
            try {
              const hostname = new URL(link).hostname.replace('www.', '');
              return `- [${hostname}](${link})`;
            } catch {
              return `- [Lien Source](${link})`;
            }
          }).join("\n");
        }
      }

      const assistantMessage: Message = {
        role: 'assistant',
        content: content,
        timestamp: new Date()
      };

      setMessages(prev => [...prev, assistantMessage]);

      // Save assistant response to Firestore
      if (user) {
        try {
          await addDoc(collection(db, 'history'), {
            uid: user.uid,
            role: 'assistant',
            content: content,
            timestamp: serverTimestamp()
          });
        } catch (e) {
          console.error("Error saving assistant message:", e);
        }
      }

    } catch (error) {
      console.error("AI Error:", error);
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: "Une erreur est survenue lors de la récupération des données. Veuillez vérifier votre connexion.",
        timestamp: new Date()
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchCountryProfile = async (country: string) => {
    setSelectedCountry(country);
    setCountryData(null);
    setIsLoading(true);
    setActiveTab('profile');

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Fournis une fiche technique brute pour le pays suivant : ${country}. 
        Inclus : Capitale, Population, PIB, Date d'entrée à l'ONU, Langues officielles, et 3 points clés de sa politique étrangère actuelle (faits uniquement). 
        Formatte en Markdown propre. Cite impérativement tes sources en bas.`,
        config: {
          systemInstruction: getSystemInstruction(sessionConfig || undefined),
          temperature: 0.1,
          tools: [{ googleSearch: {} }],
        }
      });

      let content = response.text || "Données non disponibles.";
      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (groundingChunks && groundingChunks.length > 0) {
        const links = groundingChunks
          .map(chunk => chunk.web?.uri)
          .filter((uri): uri is string => !!uri);
        
        if (links.length > 0) {
          const uniqueLinks = Array.from(new Set(links)).slice(0, 4);
          content += "\n\n---\n**🔗 Sources Web Officielles :**\n" + uniqueLinks.map(link => {
            try {
              const hostname = new URL(link).hostname.replace('www.', '');
              return `- [${hostname}](${link})`;
            } catch {
              return `- [Lien Source](${link})`;
            }
          }).join("\n");
        }
      }

      setCountryData(content);
    } catch (error) {
      setCountryData("Erreur lors du chargement de la fiche pays.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    
    const others = tempConfig.others.split(',').map(s => s.trim()).filter(s => s !== '');
    const config: SessionConfig = {
      committee: tempConfig.committee,
      myDelegation: tempConfig.myDelegation,
      otherDelegations: others
    };

    setSessionConfig(config);
    setIsConfigModalOpen(false);

    // Save to Firestore
    if (user) {
      try {
        await setDoc(doc(db, 'sessions', user.uid), {
          ...config,
          uid: user.uid,
          updatedAt: serverTimestamp()
        });
      } catch (e) {
        console.error("Error saving session config:", e);
      }
    }

    // Fetch info for all delegations
    const allCountries = [config.myDelegation, ...others];
    const infoPromises = allCountries.map(async (country) => {
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
        const response = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: `Donne des informations stratégiques brutes pour ${country} dans le cadre du comité ${config.committee}. 
          Inclus : Position historique sur ce thème, alliances majeures, et statistiques clés. Pas de discours.`,
          config: {
            systemInstruction: getSystemInstruction(config),
            temperature: 0.1,
            tools: [{ googleSearch: {} }],
          }
        });
        return { name: country, content: response.text || "Données non disponibles." };
      } catch (e) {
        return { name: country, content: "Erreur de chargement." };
      }
    });

    const results = await Promise.all(infoPromises);
    setDelegationsInfo(results);
    setIsLoading(false);
    setActiveTab('delegations');
  };

  if (!isAuthReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-4">
          <Loader2 className="w-12 h-12 animate-spin text-blue-600 mx-auto" />
          <p className="text-slate-500 font-medium animate-pulse">Initialisation de la session sécurisée...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans flex flex-col">
      {/* Header */}
      <header className="bg-blue-900 text-white shadow-lg p-4 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-white/10 p-2 rounded-lg">
              <Globe className="w-6 h-6 text-blue-200" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">MUN Data Panel</h1>
              <p className="text-xs text-blue-200 font-medium uppercase tracking-wider">Assistant de Recherche Délégué</p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex items-center gap-3">
                <div className="hidden sm:flex flex-col items-end">
                  <span className="text-xs font-bold text-white">{user.displayName}</span>
                  <button onClick={handleLogout} className="text-[10px] text-blue-300 hover:text-white transition-colors flex items-center gap-1">
                    <LogOut className="w-3 h-3" /> Déconnexion
                  </button>
                </div>
                {user.photoURL && <img src={user.photoURL} alt="User" className="w-8 h-8 rounded-full border border-blue-700" referrerPolicy="no-referrer" />}
              </div>
            ) : (
              <button 
                onClick={handleLogin}
                className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-lg text-sm font-bold transition-all flex items-center gap-2 border border-white/20"
              >
                <LogIn className="w-4 h-4" />
                Connexion
              </button>
            )}
            <button 
              onClick={() => setIsConfigModalOpen(true)}
              className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm font-bold transition-all flex items-center gap-2 shadow-sm"
            >
              <History className="w-4 h-4" />
              {sessionConfig ? "Modifier Session" : "Configurer Session"}
            </button>
            <div className="hidden md:flex items-center gap-2 bg-blue-800/50 px-3 py-1.5 rounded-full border border-blue-700">
              <ShieldCheck className="w-4 h-4 text-green-400" />
              <span className="text-xs font-semibold">IA Certifiée - Sans Rédaction</span>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto flex flex-col md:flex-row gap-6 p-4 md:p-6 overflow-hidden">
        {/* Sidebar Navigation */}
        <nav className="w-full md:w-64 flex flex-col gap-2 shrink-0">
          <button 
            onClick={() => setActiveTab('research')}
            className={cn(
              "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 text-left",
              activeTab === 'research' ? "bg-blue-600 text-white shadow-md" : "hover:bg-white text-slate-600 hover:text-blue-600"
            )}
          >
            <Search className="w-5 h-5" />
            <span className="font-medium">Recherche de Données</span>
          </button>
          <button 
            onClick={() => setActiveTab('profile')}
            className={cn(
              "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 text-left",
              activeTab === 'profile' ? "bg-blue-600 text-white shadow-md" : "hover:bg-white text-slate-600 hover:text-blue-600"
            )}
          >
            <Database className="w-5 h-5" />
            <span className="font-medium">Fiches Pays</span>
          </button>
          <button 
            onClick={() => setActiveTab('delegations')}
            disabled={!sessionConfig}
            className={cn(
              "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 text-left",
              !sessionConfig ? "opacity-50 cursor-not-allowed" : "",
              activeTab === 'delegations' ? "bg-blue-600 text-white shadow-md" : "hover:bg-white text-slate-600 hover:text-blue-600"
            )}
          >
            <User className="w-5 h-5" />
            <span className="font-medium">Délégations Session</span>
          </button>
          <button 
            onClick={() => setActiveTab('reference')}
            className={cn(
              "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 text-left",
              activeTab === 'reference' ? "bg-blue-600 text-white shadow-md" : "hover:bg-white text-slate-600 hover:text-blue-600"
            )}
          >
            <BookOpen className="w-5 h-5" />
            <span className="font-medium">Références ONU</span>
          </button>

          <div className="mt-auto pt-6 border-t border-slate-200">
            {sessionConfig && (
              <div className="mb-4 p-3 bg-blue-50 rounded-xl border border-blue-100">
                <p className="text-[10px] font-bold text-blue-800 uppercase mb-1">Session Active</p>
                <p className="text-xs font-bold text-slate-700 truncate">{sessionConfig.committee}</p>
                <p className="text-[10px] text-slate-500">Représentant : {sessionConfig.myDelegation}</p>
              </div>
            )}
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <div className="flex items-center gap-2 text-amber-800 mb-2">
                <AlertTriangle className="w-4 h-4" />
                <span className="text-xs font-bold uppercase">Rappel Éthique</span>
              </div>
              <p className="text-[11px] text-amber-700 leading-relaxed">
                Cette IA est configurée pour ne fournir que des données brutes. La rédaction de discours et de résolutions doit rester le travail exclusif du délégué.
              </p>
            </div>
          </div>
        </nav>

        {/* Content Area */}
        <div className="flex-1 bg-white rounded-2xl shadow-sm border border-slate-200 flex flex-col overflow-hidden">
          <AnimatePresence mode="wait">
            {activeTab === 'research' && (
              <motion.div 
                key="research"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="flex flex-col h-full"
              >
                {/* Messages Area */}
                <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
                  {messages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4">
                      <div className="w-16 h-16 bg-blue-50 rounded-full flex items-center justify-center">
                        <Search className="w-8 h-8 text-blue-600" />
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-slate-800">Prêt pour la recherche ?</h3>
                        <p className="text-sm text-slate-500 mt-1">
                          Demandez des statistiques, des traités, ou des positions officielles. 
                          Ex: "Quelles sont les émissions de CO2 de l'Inde en 2022 ?"
                        </p>
                        {sessionConfig && (
                          <div className="mt-4 p-3 bg-blue-50 rounded-lg text-xs text-blue-700 border border-blue-100">
                            Recherche optimisée pour le comité <strong>{sessionConfig.committee}</strong>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    messages.map((msg, idx) => (
                      <div 
                        key={idx} 
                        className={cn(
                          "flex gap-4 max-w-3xl",
                          msg.role === 'user' ? "ml-auto flex-row-reverse" : ""
                        )}
                      >
                        <div className={cn(
                          "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                          msg.role === 'user' ? "bg-slate-200" : "bg-blue-600 text-white"
                        )}>
                          {msg.role === 'user' ? <User className="w-5 h-5" /> : <Globe className="w-5 h-5" />}
                        </div>
                        <div className={cn(
                          "p-4 rounded-2xl text-sm leading-relaxed",
                          msg.role === 'user' ? "bg-slate-100 text-slate-800" : "bg-blue-50 text-slate-800 border border-blue-100"
                        )}>
                          <div className="prose prose-sm max-w-none prose-blue">
                            <ReactMarkdown>{msg.content}</ReactMarkdown>
                          </div>
                          <div className="mt-2 text-[10px] opacity-50 font-mono">
                            {msg.timestamp.toLocaleTimeString()}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                  {isLoading && (
                    <div className="flex gap-4">
                      <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center animate-pulse">
                        <Globe className="w-5 h-5 text-white" />
                      </div>
                      <div className="bg-blue-50 p-4 rounded-2xl flex items-center gap-3">
                        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                        <span className="text-sm text-blue-600 font-medium">Extraction des données en cours...</span>
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Input Area */}
                <div className="p-4 border-t border-slate-100 bg-slate-50/50">
                  {!user ? (
                    <div className="flex flex-col items-center justify-center py-4 text-center">
                      <p className="text-sm text-slate-500 mb-3">Connectez-vous pour sauvegarder votre historique de recherche.</p>
                      <button 
                        onClick={handleLogin}
                        className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-xl font-bold transition-all flex items-center gap-2 shadow-md"
                      >
                        <LogIn className="w-4 h-4" />
                        Se connecter avec Google
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleResearch} className="flex gap-2">
                      <input 
                        type="text" 
                        value={queryText}
                        onChange={(e) => setQueryText(e.target.value)}
                        placeholder="Entrez votre requête de données..."
                        className="flex-1 bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all"
                      />
                      <button 
                        type="submit"
                        disabled={isLoading || !queryText.trim()}
                        className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white px-6 py-3 rounded-xl font-bold transition-all flex items-center gap-2"
                      >
                        {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
                        <span className="hidden sm:inline">Rechercher</span>
                      </button>
                    </form>
                  )}
                  <p className="mt-2 text-[10px] text-slate-400 text-center">
                    L'IA peut faire des erreurs. Vérifiez toujours les données critiques auprès des sources officielles de l'ONU.
                  </p>
                </div>
              </motion.div>
            )}

            {activeTab === 'profile' && (
              <motion.div 
                key="profile"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="p-6 h-full flex flex-col"
              >
                <h2 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-2">
                  <Database className="w-6 h-6 text-blue-600" />
                  Fiches Techniques par Pays
                </h2>

                <div className="flex flex-wrap gap-2 mb-8">
                  {COMMON_COUNTRIES.map(country => (
                    <button
                      key={country}
                      onClick={() => fetchCountryProfile(country)}
                      className={cn(
                        "px-4 py-2 rounded-full text-sm font-medium transition-all",
                        selectedCountry === country 
                          ? "bg-blue-600 text-white shadow-md" 
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      )}
                    >
                      {country}
                    </button>
                  ))}
                  <div className="relative">
                    <input 
                      type="text" 
                      placeholder="Autre pays..."
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') fetchCountryProfile(e.currentTarget.value);
                      }}
                      className="px-4 py-2 rounded-full text-sm bg-slate-100 border-none focus:ring-2 focus:ring-blue-500 w-32 focus:w-48 transition-all"
                    />
                  </div>
                </div>

                <div className="flex-1 bg-slate-50 rounded-2xl border border-slate-100 p-6 overflow-y-auto">
                  {isLoading && !countryData ? (
                    <div className="h-full flex flex-col items-center justify-center space-y-4">
                      <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                      <p className="text-slate-500 font-medium">Compilation de la fiche pays...</p>
                    </div>
                  ) : countryData ? (
                    <div className="prose prose-blue max-w-none">
                      <ReactMarkdown>{countryData}</ReactMarkdown>
                    </div>
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-50">
                      <Globe className="w-12 h-12 text-slate-300" />
                      <p className="text-slate-500">Sélectionnez un pays pour voir sa fiche technique.</p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {activeTab === 'delegations' && (
              <motion.div 
                key="delegations"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="p-6 h-full flex flex-col"
              >
                <h2 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-2">
                  <User className="w-6 h-6 text-blue-600" />
                  Délégations de la Session
                </h2>

                <div className="flex-1 overflow-y-auto space-y-6">
                  {delegationsInfo.map((info, idx) => (
                    <div key={idx} className="bg-slate-50 rounded-2xl border border-slate-100 p-6">
                      <div className="flex items-center gap-3 mb-4">
                        <div className={cn(
                          "w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-sm",
                          info.name === sessionConfig?.myDelegation ? "bg-blue-600" : "bg-slate-400"
                        )}>
                          {info.name.substring(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <h3 className="font-bold text-slate-800">{info.name}</h3>
                          <p className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">
                            {info.name === sessionConfig?.myDelegation ? "Votre Délégation" : "Délégation Clé"}
                          </p>
                        </div>
                      </div>
                      <div className="prose prose-sm max-w-none prose-blue">
                        <ReactMarkdown>{info.content}</ReactMarkdown>
                      </div>
                    </div>
                  ))}
                  {isLoading && delegationsInfo.length === 0 && (
                    <div className="h-full flex flex-col items-center justify-center space-y-4 py-20">
                      <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                      <p className="text-slate-500 font-medium">Analyse des délégations en cours...</p>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {activeTab === 'reference' && (
              <motion.div 
                key="reference"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="p-6 h-full overflow-y-auto"
              >
                <h2 className="text-xl font-bold text-slate-800 mb-6 flex items-center gap-2">
                  <BookOpen className="w-6 h-6 text-blue-600" />
                  Ressources et Références
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
                  {QUICK_LINKS.map((link, idx) => (
                    <a 
                      key={idx}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-4 bg-white border border-slate-200 rounded-xl hover:border-blue-300 hover:shadow-md transition-all group"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-700">{link.title}</span>
                        <ExternalLink className="w-4 h-4 text-slate-400 group-hover:text-blue-600" />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">Source officielle ONU / MUN</p>
                    </a>
                  ))}
                </div>

                <div className="space-y-6">
                  <h3 className="font-bold text-slate-800 border-b pb-2">Glossaire MUN Essentiel</h3>
                  <div className="grid grid-cols-1 gap-3">
                    {[
                      { term: "Point d'Ordre", def: "Utilisé pour signaler une violation des règles de procédure." },
                      { term: "Caucus Modéré", def: "Débat structuré où les délégués parlent à tour de rôle sur un sujet précis." },
                      { term: "Caucus Non-Modéré", def: "Période de lobbying informel pour rédiger des résolutions." },
                      { term: "Droit de Réponse", def: "Accordé si l'intégrité nationale d'un pays a été insultée." },
                    ].map((item, idx) => (
                      <div key={idx} className="flex gap-4 p-3 rounded-lg hover:bg-slate-50 transition-colors">
                        <div className="w-2 h-2 rounded-full bg-blue-400 mt-2 shrink-0" />
                        <div>
                          <span className="font-bold text-sm text-slate-700">{item.term} : </span>
                          <span className="text-sm text-slate-600">{item.def}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Config Modal */}
      <AnimatePresence>
        {isConfigModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsConfigModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden"
            >
              <div className="bg-blue-900 p-6 text-white">
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <History className="w-6 h-6" />
                  Configuration de la Session
                </h2>
                <p className="text-blue-200 text-sm mt-1">Personnalisez l'assistant selon votre comité actuel.</p>
              </div>
              <form onSubmit={handleSaveConfig} className="p-6 space-y-4">
                <div>
                  <label className="block text-sm font-bold text-slate-700 mb-1">Comité / Thème</label>
                  <input 
                    required
                    type="text" 
                    value={tempConfig.committee}
                    onChange={(e) => setTempConfig({...tempConfig, committee: e.target.value})}
                    placeholder="ex: DISEC - Désarmement, SOCHUM..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-700 mb-1">Votre Délégation</label>
                  <input 
                    required
                    type="text" 
                    value={tempConfig.myDelegation}
                    onChange={(e) => setTempConfig({...tempConfig, myDelegation: e.target.value})}
                    placeholder="ex: France, Japon..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-700 mb-1">Autres Délégations Clés (facultatif)</label>
                  <input 
                    type="text" 
                    value={tempConfig.others}
                    onChange={(e) => setTempConfig({...tempConfig, others: e.target.value})}
                    placeholder="Séparez par des virgules (ex: USA, Chine, Russie)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all"
                  />
                  <p className="text-[10px] text-slate-400 mt-1 italic">L'IA analysera leurs positions par rapport à votre comité.</p>
                </div>
                <div className="flex gap-3 pt-4">
                  <button 
                    type="button"
                    onClick={() => setIsConfigModalOpen(false)}
                    className="flex-1 px-6 py-3 rounded-xl font-bold text-slate-600 hover:bg-slate-100 transition-all"
                  >
                    Annuler
                  </button>
                  <button 
                    type="submit"
                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-bold transition-all shadow-lg shadow-blue-200"
                  >
                    Lancer la Session
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Footer Status */}
      <footer className="bg-white border-t border-slate-200 p-2 text-[10px] text-slate-400">
        <div className="max-w-7xl mx-auto flex justify-between items-center px-4">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
              Système Opérationnel
            </span>
            <span>Modèle: Gemini 3 Flash</span>
          </div>
          <div className="font-medium">
            © 2026 MUN Data Panel - Outil d'Aide à la Décision
          </div>
        </div>
      </footer>
    </div>
  );
}
